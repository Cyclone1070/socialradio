# Architecture

This is the placement and runtime contract for SocialRadio. It is a summary of
the rules enforced by `src/architecture.spec.ts`; if they disagree, the spec wins.

Last verified: **2026-12-21**.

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
   `src/domain/` package.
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

All model calls go through `LlmService` (`src/infrastructure/llm/llm.service.ts`),
which owns structured and text generation, timeouts and error mapping. Provider
construction is behind `LlmProvider` and `LlmProviderRegistry`
(`src/infrastructure/llm/llm-provider.ts`). `DeepSeekLlmProvider`
(`src/infrastructure/llm/deepseek-llm-provider.ts`) is the only built-in adapter;
it owns the `@ai-sdk/deepseek` connection and the vision-model allowlist. The
writer and reviewer reach this layer through `AiSdkScriptModel` and the
script-owned `ScriptModel` boundary. The story gate is separate: it uses
`JevGateDecisionClient` with Jev state/Noul decisions, not this LLM layer.

`LLM_PROVIDER` selects a registered adapter for the writer and reviewer.
`WRITER_LLM_PROVIDER` and `REVIEWER_LLM_PROVIDER` override it per role; otherwise
`LLM_PROVIDER` is the fallback. The gate uses `TYPESAFE_API_KEY` and optional
`GATE_JEV_MODEL` / `GATE_JEV_BASE_URL`, not LLM_PROVIDER. Each role's `*_API_KEY`, `*_BASE_URL`, `*_MODEL`
and `*_VISION_MODEL` follow the existing fallback to the matching `LLM_*`
settings. `deepseek` is the default.

Adding a provider is a code change in one adapter:

1. Depend on that vendor's official Vercel AI SDK provider package and implement
   `LlmProvider`: `id`, `createLanguageModel({ apiKey, baseURL, model })` and
   `supportsVision(model)`.
2. Add its instance to the `LLM_PROVIDERS` factory in `LlmModule`
   (`src/infrastructure/llm/llm.module.ts`).
3. Set `LLM_PROVIDER` (or a role-specific provider setting), credentials, base
   URL and model in the environment.

No story rule, prompt, decision schema, stored field or `ScriptModel` caller
changes. `llm.service.spec.ts` exercises this route with a second in-memory
provider selected by settings.

The limits of the seam are deliberate: provider adapters are compiled and
registered, not loaded as plugins by name. There is no automatic fallback, load
balancing or cost routing between providers. The connection contract carries
only `apiKey`, `baseURL` and `model`, so a provider with other credential fields
needs an adapter-specific code change. A provider must implement the AI SDK
`LanguageModel` interface and support the `generateText` + `Output.object`
structured path and `streamText`. Vision capability is adapter-owned, not
discovered at runtime. The wiring is unit-tested; Tier 1 uses deterministic
mocks, and there is no live alternate-provider contract test.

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
