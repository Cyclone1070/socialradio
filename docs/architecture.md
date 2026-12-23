# Architecture

This is the placement and runtime contract for SocialRadio. It is a summary of
the rules enforced by `src/architecture.spec.ts`; if they disagree, the spec wins.

Last verified: **2026-12-23**.

## Runtime shape

```text
HTTP client
   │
   ▼
Nest app (src/) ──────────────► Postgres / S3-compatible storage
   │
   ├── reddit-fetcher (HTTP) ─────► browserless
   └── voice-service (HTTP)

scrape-worker (same app image, no HTTP port)
   └── claims scrape_job rows and drives the fetcher

pipeline-worker (same app image, no HTTP port, poll-only)
   ├── collects due Reddit/RSS sources attached to line-ups
   ├── sweeps story state (stale, held repair, retention, RSS raw purge)
   └── prepares and gates stories per channel under a story claim
```

- The app is one Nest package under `src/`, split into feature slices.
- `reddit-fetcher/` and `voice-service/` are root-level sidecars. The app reaches
  them by URL only.
- `scrape-worker` is a separate process built from the same app image. It owns
  durable scrape jobs, not HTTP traffic.
- `pipeline-worker` is a separate poll-only process built from the same app image
  (`src/pipeline-worker.ts`, `src/channel/pipeline-worker.module.ts`). Every
  `PIPELINE_SWEEP_MS` it collects due sources, calls `StoryContract.sweep`, then
  takes a per-channel claim to prepare/gate stories for channels with a line-up.
  It is not an HTTP service and does not use a database `LISTEN` connection.
- The runtime compose file is
  [`deployment/docker/docker-compose.yml`](../deployment/docker/docker-compose.yml);
  the test stack has its own
  [`docker-compose.test.yml`](../deployment/tests/docker-compose.test.yml).

## Slice rules

1. **Organise by domain, not by technical layer.**
   `src/channel/` owns channels, line-up, playback, slot filling and the
   pipeline-worker runner; `src/content/` owns Reddit/RSS acquisition, sources,
   post/article persistence, media capture and link snapshots; `src/story/`
   owns grouping, the quality gate, story state and picking; `src/script/` owns
   the writer/reviewer prompts, validation and the ScriptModel boundary; `src/voice/` owns the
   speech-service client.
2. **Cross-slice imports must be on the allowlist.**
   Every edge is declared in `SLICE_EDGES` in `src/architecture.spec.ts`
   (currently `channel -> content, story, script, voice, media, user`;
   `story -> content`; `script -> story`; `voice -> script`; `content -> user`).
   Adding an edge is a deliberate one-line change; the graph must stay acyclic.
3. **A contract lives with its implementer.**
   For example, `content/content.contract.ts` is implemented by `content` and
   imported by a caller; `story/story.contract.ts` and
   `script/script.contract.ts` follow the same rule. There is no shared
   domain package.
4. **A payload type lives with its producer.**
   `content/types/content-item.types.ts` and `content/types/source.types.ts` are
   the content shapes; `story/types/story.types.ts` carries `StoryMaterial`
   and `SlotPick`; `script/types/script.types.ts` carries `ScriptRequest`,
   `Script`, `ScriptOutcome`, `ScriptRejection` and `ScriptRunError`. Consumers import them along an allowed edge.
5. **Entities use scalar IDs across slices.**
   An entity never imports a peer slice's entity. Cross-slice references are
   `<name>Id: string`.
6. **Infrastructure is below every slice.**
   `src/infrastructure/` may be imported by slices and imports no slice. The one
   exception is `infrastructure/database/schemas/`, which may import entity files
   because it maps them.

### Ownership

| Slice | Owns | Does not own |
|---|---|---|
| `content` | Reddit communities, RSS feeds, posts, comments, articles, sources, collection, media capture and link snapshots; exposes `ContentContract` | stories, slots, scripts, model providers |
| `story` | grouping and match evidence, typed quality gate, story status/pool/held/aired state, picker, cleanup; exposes `StoryContract` | line-up, segments, playback, provider clients |
| `channel` | channels, line-up and slots, segment queue, fill orchestration, playback/HLS, story preparation claims in the pipeline worker; exposes channel routes | story rules, writer prompts |
| `script` | writer/reviewer loop, slot-kind prompts, script parsing and validation; exposes `ScriptContract` | story storage, picking |
| `voice` | speech-service boundary and audio storage; exposes `VoiceContract` | scene direction, cast policy |
| `media` | music, break liner and jingle pools for playback filler | line-up slots |

The pipeline-worker process lives in `src/channel/` and orchestrates across the
slice contracts; it does not own collection, grouping or gating logic.

## Model provider boundary

Model calls go through the config-driven AI SDK router in
`src/infrastructure/llm/`. `ModelConfigStore` reads `config/config.json` on
each call; `ModelProviderLoader` dynamically imports the provider package and
factory named in config; and `runModelFallback` tries the role’s routes in
order until one succeeds. There are no vendor adapter classes registered in
source. Compose bind-mounts the config directory read-only into `app` and
`pipeline-worker`, so editing the host file applies without rebuilding the
image. `MODEL_CONFIG_PATH` can point at another mounted file; the default is
`config/config.json`, validated by `config/config.schema.json`.

Writer and reviewer reach the router through `AiSdkScriptModel` and the
script-owned `ScriptModel` boundary. Each role declares `kind: "language"` and
an ordered `routes` array. A route names a configured provider and model. A
provider entry supplies `package`, `create` and optional `options`; its
`apiKeyEnvs` names environment variables whose keys are tried in order before
the next route. A provider-call failure moves to the next candidate. AI SDK
`maxRetries` is disabled so this route order is the retry policy. A
schema-invalid structured answer becomes `ScriptModelFormatError` and goes back
to the existing repair loop instead. Routes with `capabilities.vision: true`
are the only candidates used for image input.

The story gate is a separate `story_gate` role with `kind: "decision"`.
`AiSdkGateDecisionClient` uses AI SDK `experimental_decide`: the direct-API
Noul request maps to a Boolean question, and the returned probability is
thresholded by `parseGateDecision`. It uses the same ordered route fallback
and does not share writer/reviewer routes.

`apiKeyEnvs` contains only environment variable names; secrets stay in the
environment. Dynamic provider packages are installed dependencies — we do not
install arbitrary packages at runtime.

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
outlive its subject. Four declared area specs are the exception: this file's spec
(`src/architecture.spec.ts`), the ORM entity mapping, the schema snapshot, and the
schema-directory suite. The spec file is the authority, not this table.

Every table—including tables queried through the scrape queue's rare handwritten
SQL—must be mapped by an `EntitySchema` so migration generation and the schema
snapshot see it. The scrape queue is the only production file allowed to call
`em.execute`; new raw-SQL persistence needs a deliberate allowlist change here and
a matching schema mapping.

## Line-up and fill flow

- A line-up is the ordered set of slots for a channel (`LineupService`,
  `src/channel/lineup.service.ts`). Slot kinds are `call_in` (Reddit sources only)
  and `news_roundup` (RSS feeds only).
- The starting loop is four 15-minute talk slots (three call-in, one news
  roundup). `channel.loop_order` holds the shuffled play order used across the
  whole loop; it is regenerated when a line-up is saved and when a loop ends,
  never mid-loop. A fill block is at most two talk slots
  (`SlotFillerService.fillBlock`) and never crosses a loop boundary.
- The material around talk blocks is policy in `src/channel/break-shape.ts` (`breakShape`): a break is one break liner plus one music track; a watchdog filler is two music tracks, with a break liner only when it follows a talk or jingle. `QueueService.appendBlock` prepends a jingle when the previous segment in the queue is music and the next block starts with talk; a break does not own the jingle. See [content-pipeline-decisions.md](content-pipeline-decisions.md#line-up-and-loop).
- `MediaService.draw` (`src/media/media.service.ts`) checks the bucket before serving a music, break liner or jingle row. Rows whose object is missing are excluded (with a warning); if nothing servable remains the pool is empty. The in-process existence cache is per app instance.
- `PlaybackService` notices low runway and calls `QueueService.bufferAhead`.
  A channel-row claim lease serializes fills. `SlotFillerService` picks stories
  through `StoryContract.pickForSlot` (holding them under the buffer claim token),
  calls `ScriptContract.writeScript`, synthesizes through
  `VoiceContract.synthesizeScript`, and appends the produced segments in one
  transaction (`QueueService.appendBlock`).
- Append re-validates the slots, loop order and held story state, inserts talk
  segments with their `slotId`/`slotKind`, calls `StoryContract.commitAired` on
  the same transaction, then advances `channel.next_slot_position` (and rotates
  `loop_order` when the block ends the loop). Break/music/jingle segments do not
  move the line-up cursor. A rejected script releases or parks its stories; two
  script rejections park a story as `writer_rejected`.
- The story slice owns grouping, gating and story state
  (`StoryService`, `StoryPrepService`, `StoryGateService`,
  `StoryPickerService`, `StoryCleanupService`). `pipeline-worker` drives
  collection, cleanup and preparation; quality gating runs after grouping for each
  affected channel. Holds are claim-scoped, with no separate hold timer.

## HLS and the lazy playhead

- Public manifests are served by `GET /channels/:id/live.m3u8` with
  `Cache-Control: public, max-age=2, s-maxage=2`.
- Private manifests use `private, no-store`.
- The playhead is computed from persisted channel timestamps, not process memory.
- A channel with no manifest request for the idle timeout (default 600 seconds,
  `IDLE_TIMEOUT_SECONDS`) freezes; the next request resumes from the stored state.
- When runway falls below `RUNWAY_LOW_WATER_SECONDS` (900 seconds, 15 minutes),
  `bufferAhead` is triggered asynchronously; `ensureFiller` runs the watchdog at
  `FILLER_RUNWAY_SECONDS` (60 seconds) before the manifest is served. Neither is
  a "fewer than four segments" rule.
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
| Worker process | `src/<slice>/` plus a root entry | `<name>-worker.service.ts`/`<name>-worker.module.ts`; entry `src/<name>-worker.ts` |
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
