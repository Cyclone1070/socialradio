# TTS provider and worker boundary

Last verified: **2026-12-21**. Status: **implemented and deployed on Modal L4**. The
transport smoke passed; the listening gate for the new derived pool is still
pending.

This is the as-built boundary between `voice-service` and the GPU render
worker.
As of 2026-12-22 the worker batches up to 64 utterance prompts across turns. A
Whisper transcript guard checks every batch clip against its script; a failed
clip is re-rendered on the per-turn path. `render_timing` records guardChecks
and guardRetries. Batch 128 remains disabled.
 It does not change the locked pipeline or the approval rules in
[pipeline.md](pipeline.md), [cast.md](cast.md) and [quality-gates.md](quality-gates.md).

## Decision

The app-facing boundary stays at `src/voice`: it calls `voice-service` with a
typed envelope containing the accepted `Script`, `channelId`, the committed
rotation hints and an absolute deadline, and gets audio, measured duration and a
speaker-keyed `voiceCast` (with its catalogue version). The app never sees a
model, seed, sample rate, voice recipe or GPU URL.

`voice-service` owns the immutable catalogue and **stateless voice resolution**:

- load the immutable catalogue and resolve every script-owned speaker from the
  app-supplied predecessor hint (no mutable process cursor);
- choose the deterministic seed, build the job and split it into turn-boundary
  chunks when necessary;
- send that job through the `SpeechRenderer` port;
- validate every returned clip, reorder by `turnId`, concatenate, encode the
  app MP3 and measure its duration.

The app's channel slice owns **durable rotation state**. It reads
`ChannelVoiceRotation` before synthesis, puts the predecessor hint in the
envelope, carries the returned cast in `BlockSegmentSpec`, and writes
`SegmentVoiceCast` plus the new rotation inside the existing
`QueueService.appendBlock` transaction. A failed render or rejected block writes
no cast and does not advance rotation.

The worker owns **computation only**: Libra-TTS synthesis, terminal repair,
OpenVoice V2 conversion for derived voices, the stable FX chain, resampling and
canonical per-turn WAV output. It receives a fully resolved job: no speaker
name, channel, story, script or app credential crosses the boundary.

```text
channel -> VoiceContract (channel rotation hint + deadline)
                                         -> POST /synthesize -> voice-service
                                                |
                                      cast + build SpeechRenderJob + log
                                                |
                                         SpeechRenderer port
                                        /                     \
                          msedge-placeholder           http-libra-openvoice-v2
                          (explicit dev/test)                    |
                                                       Modal L4 render worker
                                                       Libra -> terminal repair
                                                       -> OpenVoice -> FX
                                                       -> canonical 24 kHz WAV
                                                |
                                  validate -> concat -> MP3 -> measure
                                                |
                                  QueueService.appendBlock (one DB transaction)
                                  writes talk segment + SegmentVoiceCast + rotation
```

## Contracts

The TypeScript port is `voice-service/src/speech-renderer.ts`: `RenderVoice`,
`SpeechTurnPlan`, `SpeechRenderJob`, `SpeechRenderResult`, `SpeechRenderer`,
`SpeechRenderError` and `SpeechRendererRegistry`. The job/output shape has
`protocolVersion: 1`; output is always 24 kHz, mono, PCM16 WAV. `fxChain` is
one of the two supported ids in `SPEECH_FX_CHAINS`. A derived voice crosses
base voices and pins OpenVoice `tau: 0.3`, the reference id plus SHA-256 and
the FX chain.

`voice-service/src/speech-plan.ts` (`buildSpeechJob`) turns an accepted script
into one immutable job:

- stage-direction-only turns are removed by the existing `cleanSpokenText`;
  every remaining turn keeps its original text and inline vocal tags;
- `turnId` is `turn-<original index>`; `seedForTurn` is the deterministic
  seed existing before this change;
- the job id is a SHA-256 over the catalogue version and the resolved turns;
  a retry resends the same object;
- only the fully resolved `RenderVoice`, delivery, seed and text travel to the
  worker. No role, story, channel or script document is in the job.

`voice-service/src/synthesizer.ts` (`synthesizeTrack`) logs a job summary
(job id, catalogue version and turn counts) at info, the text-bearing job only
at debug, then calls the selected renderer. On success it logs the measured
audio seconds, bytes, milliseconds and catalogue version; the worker separately logs
one machine-readable `render_timing` line per render. It does not log audio
text at info. `validateSpeechRenderResult` checks the returned `jobId` and
`rendererId`, requires exactly one clip per turn with no extra or duplicate
ids, validates every WAV as canonical 24 kHz mono PCM16 and requires positive
total samples. Clips are reordered by job order and their PCM is concatenated
before the MP3 encode. Large jobs are split at turn boundaries with deterministic
chunk job ids (same turn ids and seeds); each chunk is retried and validated on
its own.

The Python mirror is `tts/renderer/contract.py` (Pydantic, camelCase aliases,
`extra="forbid"`, the same enums and constraints). The shared
`tts/renderer/fixtures/speech-render-job.golden.json` is produced by the real
TypeScript planner and is asserted by both the TypeScript and Python contract
tests.

## Voice catalogue and casting

`voice-service/catalog/voice-catalog.json` is the immutable snapshot loaded by
`voice-service/src/voice-catalog.ts` at startup. Its Zod schema rejects unknown
fields, unknown voice ids, duplicate ids/pool entries, unused voices, unsafe
reference ids, unknown FX chains, a performer equal to the target, a tau other
than 0.3 and malformed hashes. Its `version` is a content hash.

The snapshot has four script-owned speaker assignments and 27 voice profiles:

- Nina -> `nina`, Sam -> `sam`, Bob -> `bob`; each is a direct Libra voice;
- Caller -> a 24-entry pool: 8 base-8 targets times 3 crossing families, with
  ids `caller-<target>-<family>`. The families are `phone-a`, `phone-b` and
  `room`; their complete performer and FX rules are data in
  `tts/derived/manifest.json` and the resulting recipe in the catalogue.
  All 15 non-host-target combinations come first in the pool; host-target
  combinations come last.

`src/script/script-validator.ts` exports `SCRIPT_SPEAKERS` as the script-owned
cardinality. `src/voice/voice.contract.spec.ts` requires the catalogue's
assignment keys to equal that list, requires every allowed speaker to cast and
requires unknown/retired speakers to throw. There is no `DEFAULT_VOICE` or
string fallback.

`voice-service/src/voices.ts` (`VoiceCaster`) is stateless: `cast(turns, hints)`
resolves each speaker, starts a rotating pool at the next id after the supplied
predecessor (at the pool head when no predecessor exists), and returns every
speaker's voice plus a `rotating` flag and the catalogue version.

`src/channel/entities/channel-voice-rotation.entity.ts` owns the durable
per-channel predecessor (`lastVoiceId` + `voiceCatalogVersion`), and
`segment-voice-cast.entity.ts` owns the immutable per-segment speaker → voice
evidence. `SlotFillerService` reads the committed hint and passes the previous
slot's returned cast as the next slot's hint within one block.
`QueueService.validateTalkBlock` verifies the optimistic chain under the
existing channel row lock, and `recordVoiceCasting` writes the cast rows and
advances the cursor in the same transaction as the talk segments. A stale hint
rejects the whole block without writing segments, cast or rotation.

The reference provenance and hashes are in `tts/derived/manifest.json` and
`tts/derived/reference-generation.json`. The eight target clips in
`tts/derived/references/` were generated by the live worker with Libra style
`dramatic` and pace `slow`, same seed, 10.00-16.64 s each. The approved
terminal-frame check on them passed and is recorded in
`tts/derived/reference-terminal-gate.json`. The manifest is the input;
`tts/renderer/build_voice_catalog.py` verifies clip hashes and lengths and
writes the catalogue.

## HTTP transport and worker

`voice-service/src/providers/http-libra-openvoice.renderer.ts`
(`HttpLibraOpenVoiceRenderer`, id `libra-openvoice-v2`) owns the transport. It
posts the JSON job to `<VOICE_RENDERER_URL>/v1/render` with
`Authorization: Bearer <VOICE_RENDERER_TOKEN>`. If the job has an absolute
deadline the transport guard is set slightly after it, so the worker returns
its explicit 504 first; `VOICE_RENDERER_TIMEOUT_MS` (default 180000 ms) is the
fallback for jobs without one. Only 429, 5xx except 504, and connect-time
refusal errors are retryable; timeouts, malformed responses and 4xx are not.
Retries use capped exponential backoff with jitter and honour `Retry-After`.
The orchestrator makes at most two attempts for the identical immutable job.

`AudioService` sends `VOICE_SERVICE_TOKEN` as a bearer credential, and
`createApp` rejects a missing/wrong token with 401 before JSON parsing. Both
sides fail at startup when the token is absent. pino redacts the authorization
header. `/health` is the only unauthenticated route and carries only liveness.

The worker serialises engine calls and caches completed result clips in a
bounded in-process LRU (8 entries, 64 MiB), keyed by a SHA-256 of the whole
canonical job rather than by `jobId` alone. An immediate retry of the same job
therefore returns the first result without paying for the GPU twice; a changed
job that reuses an id cannot hit another job's audio. This cache is not
durable across a container restart.

The response is `multipart/form-data`: a `manifest` JSON part
`{protocolVersion: 1, jobId, rendererId, clips: [{turnId, part: "clip-0"}, ...]}`
plus one WAV part per clip. The adapter parses exactly that shape and exposes
canonical `Uint8Array` clips; it does not branch on the renderer id.

`tts/renderer/api.py` is a FastAPI app with one authenticated render route and
an unauthenticated `/health` (`{"status":"ok","rendererId":"libra-openvoice-v2"}`).
`/v1/render` compares the bearer token with `hmac.compare_digest`; missing,
invalid JSON/schema and invalid job values are 400 while auth failure is 401.
The read is capped at 2 MiB (413 above it) before JSON parsing. A missing or
stale reference raises `VoiceAssetError` and returns a sanitised, non-retryable
409 rather than a caller-fault 400. `tts/renderer/engine.py` runs a whole job
in the thread pool under a render lock. It resolves and verifies every
derived turn's reference **before** the first model call, and its reference
cache is keyed by `(id, sha256)`, not id alone. The job's optional
`deadlineAtEpochMs` is checked before every turn; expiry returns an explicit
504 `render_deadline_exceeded`. `synthesizeTrack` splits long scripts at turn
boundaries and feeds every chunk the same absolute deadline; each chunk is a
separate idempotent job.

Direct turns use Libra, terminal repair/fade and canonical WAV. Derived turns
additionally load the hash-checked reference from
`tts/derived/references/<reference.id>.wav`, convert with OpenVoice V2 (tau
0.3, watermark never loaded), resample the 22.05 kHz converter output to
24 kHz, apply the stable FX chain, then normalize and write the canonical WAV.
The worker reuses only the approved `tts/quality/libra_post.py` terminal
repair helpers; gate scripts remain offline.

`tts/renderer/modal_app.py` deploys app `late-line-tts-renderer` on a Modal
L4 with a 900 s timeout, 15 s scaledown, one max container and the
`late-line-tts-renderer-hf-cache` volume mounted at the Hugging Face cache.
That volume also holds the TorchInductor and Triton compile caches, so a later
container reuses compiled kernels instead of recompiling all of Libra. The
image pins the OpenVoice HuggingFace revision
`f36e7edfe1684461a8343844af60babc2efbb727` and checks both converter file
SHA-256s at build time.
It reads the Modal secret `voice-renderer-token` (`VOICE_RENDERER_TOKEN`)
only. The image pins Libra-TTS 0.1.1 from commit
`2642632179db91866041ba1a90d0988705217a09`, OpenVoice V2 from commit
`74a1d147b17a8c3092dd5430504bd83ef6c7eb23` and `tokenizers==0.20.3` (the
1.0 API removed `Tokenizer.encode`, which Libra 0.1.1 calls).

Deploy with `modal deploy tts/renderer/modal_app.py`. The local `.env` carries
`VOICE_RENDERER=libra-openvoice-v2`, its URL, the matching bearer token, and
`VOICE_RENDERER_TIMEOUT_MS`; compose passes only those values into
`voice-service`. `.env.example` documents the same required settings. The
token is never committed.

## Configuration and failure

`voice-service/src/speech-renderer-config.ts` (`createSpeechRendererFromEnv`)
selects exactly one adapter at boot:

- `VOICE_RENDERER=libra-openvoice-v2` requires the URL and token; the timeout is
  optional.
- `VOICE_RENDERER=msedge-placeholder` is the explicit development/test adapter
  and lives only in `voice-service/src/providers/msedge-placeholder.renderer.ts`.
- A missing or unknown `VOICE_RENDERER` is a startup error. There is no
  fallback, per-request provider field, load balancing or cost router.

The old per-turn request type and `SPEAKER_VOICE_MAP`/`CALLER_VOICE_POOL` are
gone. `voice-service/src/server.ts` creates the single configured renderer and
a stateless `VoiceCaster` at boot; it stores no rotation. The app requires
`VOICE_SERVICE_TOKEN` at startup.
`src/architecture.spec.ts` keeps model SDK
imports inside `voice-service/src/providers/` (the placeholder alone imports
`msedge-tts`; production code cannot).

A failed render never returns a partial track or a usable cast; no DB rotation
row is written. The worker holds no database, storage, app or script credentials.
Its only inputs are the authenticated job, its deployed voice assets, the
shared HF cache and the token.

## Verification (2026-12-21)

- Root `npm run gate`: 128 suites / 1,257 tests plus CLI 7 suites / 43 tests.
- `cd voice-service && npm run gate`: 11 suites / 94 tests including lint and
  `tsc --noEmit`. Python renderer tests (CPU fakes only): 38 passed, now in CI
  via `.github/workflows/ci.yml` and `tts/renderer/requirements-test.txt`.
- Tier 1 Docker: all 9 suites passed after the compose and voice-service image
  changes. It still replays the deterministic voice mock, not the live worker.
- Deployed `/health` returned 200; an unauthenticated render returned 401; an
  authenticated schema-invalid job returned 400 before model execution.
- Eight live reference clips rendered through the deployed worker, 10.00-16.64 s
  each, and passed the approved terminal-frame check.
- The earlier live end-to-end script (before the rotation-state release) produced
  a 13.728 s MP3 in 74.093 s through direct Libra, derived OpenVoice, FX and MP3
  encode. Its old `x-caller-voice-ids` response is superseded by `voiceCast`.
- The listening gate has not been signed off for the 24 new derived voices, and
  the structural-v1 / echo-comb gates have not been re-run on the new clips.
  These are pre-screens, not a substitute for listening; see
  [quality-gates.md](quality-gates.md).

The independent audit (architecture, correctness/security, tests, GPU cost) is
recorded in [audit-2026-12-21.md](audit-2026-12-21.md). Its main fixes are the
caller reservation above, reference prevalidation/hash-keyed cache, bounded
idempotent retry cache, 2 MiB worker body cap, persistent compile caches and a
shorter billed idle window. Measured on the deployed L4, a four-turn mixed job
went from 64.5 s pre-audit cold (60.2 s execution) to 56.0 s cold end-to-end
(48.3 s engine time after the compile cache warmed), with warm jobs at 2.1-2.3 s.
The remaining limit is that a truly cold container still spends about 48 s in
model load/first-use work; see the audit for the rejected experiments and next
steps.

## Deliberate limits

- One active renderer for all voices; no failover, routing, AB mixing or
  per-voice provider mixing.
- `voice-service` requires a shared `VOICE_SERVICE_TOKEN` on `/synthesize`;
  compose additionally publishes port 3002 only on `127.0.0.1`. This is a
  single-host service credential; move to workload identity/mTLS if it leaves
  that boundary.
- `VoiceContract` passes an absolute deadline derived from the slot length
  (`voiceRenderDeadlineAt`: 120 s base + 0.75 s per audio second), large
  scripts split at turn boundaries, and the worker checks the deadline before
  every turn. The worker remains capped at 900 s; an extremely long single turn
  can still overrun it.
- No streaming and no per-turn HTTP job. One script is one render job.
- Caller rotation is durable in Postgres per channel; older caller-voice
  history was never persisted, so existing channels start from the pool head.
- The render cache (8 entries / 64 MiB) is in-process only; a transient retry
  after the worker container is lost still recomputes.
- The worker is single-container with model calls serialized by the GPU
  container; it is not a high-concurrency service.
- Voice ids, reference clips, FX chains and the locked gates are data or
  approval rules, not provider configuration. New voices still require their
  own gates and listening before entering production rotation.
