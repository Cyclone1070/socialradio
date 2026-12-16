# Architecture

This is the placement and runtime contract for SocialRadio. It is a summary of
the rules enforced by `src/architecture.spec.ts`; if they disagree, the spec wins.

Last verified: **2026-12-16**.

## Runtime shape

```text
HTTP client
   │
   ▼
Nest app (src/) ──────────────► Postgres
   │                              │
   ├── reddit-fetcher (HTTP) ─────┘
   │      └── browserless
   ├── voice-service (HTTP)
   └── S3-compatible object storage

scrape-worker (same app image, no HTTP port)
   └── claims scrape_job rows and drives the fetcher
```

- The app is one Nest package under `src/`, split into feature slices.
- `reddit-fetcher/` and `voice-service/` are root-level sidecars. The app reaches
  them by URL only.
- `scrape-worker` is a separate process built from the same app image. It owns
  durable scrape jobs, not HTTP traffic.
- The runtime compose file is
  [`deployment/docker/docker-compose.yml`](../deployment/docker/docker-compose.yml);
  the test stack has its own
  [`docker-compose.test.yml`](../deployment/tests/docker-compose.test.yml).

## Slice rules

1. **Organise by domain, not by technical layer.**
   `src/channel/` owns playback and queueing; `src/content/` owns Reddit
   acquisition and post persistence; `src/script/` owns prompt construction and
   validation; `src/voice/` owns the speech-service client.
2. **Cross-slice imports must be on the allowlist.**
   Every edge is declared in `SLICE_EDGES` in `src/architecture.spec.ts`.
   Adding an edge is a deliberate one-line change; the graph must stay acyclic.
3. **A contract lives with its implementer.**
   For example, `content/content.contract.ts` is implemented by `content` and
   imported by a caller. There is no shared `src/domain/` package.
4. **A payload type lives with its producer.**
   `content/types/post.types.ts` is the post/comment shape; consumers import it
   along an allowed edge.
5. **Entities use scalar IDs across slices.**
   An entity never imports a peer slice's entity. Cross-slice references are
   `<name>Id: string`.
6. **Infrastructure is below every slice.**
   `src/infrastructure/` may be imported by slices and imports no slice. The one
   exception is `infrastructure/database/schemas/`, which may import entity files
   because it maps them.

## Enforced guardrails

`src/architecture.spec.ts` enforces:

| Rule | What it checks |
|---|---|
| 1 | Cross-slice imports follow `SLICE_EDGES` |
| 1b | The allowlist names real slices and contains no cycle |
| 2 | Infrastructure imports no slice; schema mapping imports only entities |
| 3 | Production code does not import past `src/` by relative path |
| 4 | Entity files do not import peer entities |
| 5 | One table, one schema class, in the owning slice's `entities/` directory |
| 6 | Entity files are plain objects; no ORM decorators |
| 7 | Entity Date getters clone; array getters do not leak mutable references |
| 8 | Registered schemas match injected repositories |
| 9 | Persistence goes through the ORM; no raw connections or query-builder SQL fragments. Handwritten SQL is confined to `src/content/scrape-queue.service.ts` (`em.execute`) for atomic queue and lease operations, and generated migrations. |
| 10 | No `as unknown as` in production code |

Every spec file is named after the implementation file it tests. A suite may not
outlive its subject. Four declared area specs are the exception: this file, the ORM
entity mapping, the schema snapshot, and the schema-directory suite. The spec file
is the authority, not this table.

Every table—including tables queried through the scrape queue's rare handwritten
SQL—must be mapped by an `EntitySchema` so migration generation and the schema
snapshot see it. The scrape queue is the only production file allowed to call
`em.execute`; new raw-SQL persistence needs a deliberate allowlist change here and
a matching schema mapping.

## HLS and the lazy playhead

- Public manifests are served by `GET /channels/:id/live.m3u8` with
  `Cache-Control: public, max-age=2, s-maxage=2`.
- Private manifests use `private, no-store`.
- The playhead is computed from persisted channel timestamps, not process memory.
- A channel with no manifest request for the idle timeout (default 600 seconds,
  `IDLE_TIMEOUT_SECONDS`) freezes; the next request resumes from the stored state.
- When runway falls below `RUNWAY_LOW_WATER_SECONDS` (900 seconds, 15 minutes),
  `bufferAhead` is triggered asynchronously. It is not a "fewer than four
  segments" rule.
- Audio chunks are static objects in S3-compatible storage and are uploaded with
  `Cache-Control: public, max-age=31536000`.

The CDN request-collapsing/0.5 req/s origin target is a deployment requirement,
not a code guarantee. The repository contains no CDN configuration.

## Where new code goes

| You are adding | Put it in | Name it |
|---|---|---|
| HTTP controller | `src/<slice>/` | `<name>.controller.ts` |
| Request/response DTO | `src/<slice>/dto/` | `<name>.dto.ts` |
| Entity class | `src/<slice>/entities/` | `<name>.entity.ts` |
| Service | `src/<slice>/` | `<name>.service.ts` |
| Cross-slice contract | the implementing slice | `<name>.contract.ts` |
| Payload type | the producing slice's `types/` | `<concept>.types.ts` |
| Shared technical infrastructure | `src/infrastructure/<area>/` | `<name>.service.ts` |
| Sidecar daemon | root-level `<service>/` | `Dockerfile`, `src/`, `package.json` |

If code is used by two slices, put it in the slice that owns the concept and
import it along an allowed edge. If that would create a cycle, the slice boundary
is wrong; do not add a shared grab-bag package.

## Verification

```sh
npm run gate
```

This runs formatting, lint, TypeScript, and unit tests, including
`src/architecture.spec.ts`. A docs-only change does not need the full Docker
suite, but it must not leave links or symbol references dangling.
