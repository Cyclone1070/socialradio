# Roadmap and known gaps

What SocialRadio needs and does not have yet. Last verified against the code:
**2026-12-21**.

This is the one place a "not built yet" belongs. Completed implementation logs
live in [../archive/](../archive/); current architecture is
[../architecture.md](../architecture.md); scaling is [scaling.md](scaling.md);
the content pipeline's built scope and validation gaps are in
[../content-pipeline-low-level-design.md](../content-pipeline-low-level-design.md).

Every entry says what it blocks, because that decides the order.

## Deferred to v2

### Field reporter

**Decided 2026-12-19; removal completed 2026-12-20.** The field reporter is not in the MVP: no reporter question in the gate, no Reporter speaker, no reporter selection/story and no reporter voice pool or voice continuity. The reporter path was deleted from the code in the script contract v2 rework. See [the decision record](../content-pipeline-decisions.md).

- **Blocks:** nothing in the MVP.
- **v2 scope:** the optional field reporter inside a news roundup, its suitability decision, reporter story selection, script role, voice and voice continuity.

## 1. Built, but not wired

### 1.1 No sign-up route

`UserService.create(dto, passwordHash)` exists and is unit-tested; no controller
exposes it. The only account that can exist is the admin seeded at boot from
`ADMIN_EMAIL` / `ADMIN_PASSWORD`.

- **Blocks:** multi-tenancy. Channels belong to a user, so with a single account the
  ownership model is never exercised.
- **Done means:** `POST /auth/register` behind the same validation as login, with
  duplicate-email 409 and weak-password 400 pinned by tests.

### 1.2 No media library content or write API

`src/media/` has a service and three tables (`music_track`, `break_liner`,
`jingle`), and no controller. The `media-tools` CLI can speak, add, publish,
promote, seed, and remove; the missing piece is real content and an operator
workflow, not the machinery.

- **Blocks:** a station that sounds like a station. With an empty library the queue
  still fills, but every filler points at the placeholder key
  `jingles/station-id.mp3`, which nothing uploads.
- **Done means:** break-liner pool spoken against a real engine, songs and jingles
  chosen and recorded, and reconcile-plus-prune run once against a real library
  with a deletion. Uploading arbitrary user audio is a separate security decision.

### 1.3 No CORS

`src/main.ts` never calls `enableCors`.

- **Blocks:** any browser player on another origin. Same-origin works only behind a
  proxy not in this repository.
- **Done means:** an origin allowlist from configuration, not `*`. Audio URLs are
  public; the API is not.

### 1.4 The break liner has no music under it

Segments are separate files in the manifest; nothing mixes, fades, or crossfades.
The liner starts on the last syllable of the goodbye, in a new voice, with no sting.

- **Blocks:** the break sounding like a station rather than a playlist with
  interruptions.
- **Done means:** a bed or sting under each liner, mixed when the clip is spoken,
  so playback needs no new step. The repo has `fluent-ffmpeg` in `package.json`, but
  there is no current mix step in `media-tools` or the voice service.

## 2. Never built

### 2.1 A listener client

Nothing in this repository plays the stream. The in-repo consumers of
`GET /channels/:id/live.m3u8` are curl assertions in the legacy Docker suites; no
real player is exercised.

- **Blocks:** knowing a real player accepts the manifest headers, chunk URLs, and
  storage public URL. They have only been checked by a test client.
- **Done means:** a browser or phone playing a public station end to end from a host
  that is not localhost. Probably a separate artifact, not a backend slice.

### 2.2 Content safety

No NSFW, profanity, or topic filter exists between a scraped thread and a
synthesized broadcast voice. Scraping stops at a 3,000-word comment target, with a
comment-count safety ceiling and time budgets. Per-source comment order can be set
to Top (default) or Controversial; neither order is a quality filter, and
Controversial surfaces disagreement, including heated comments.

- **Blocks:** running a station whose output you are willing to publish.
- **Done means:** a decision first — filter at ingest, filter at generation, or
  accept the source — then code that enforces it.

### 2.3 Analytics and observability

No listener counts, play history, or per-station health. Logging is structured JSON
and nothing aggregates it.

- **Blocks:** operating the thing. There is no way to answer "is anyone listening",
  "what aired last night", or "has generation been failing for an hour".
- **Done means:** at minimum a health signal when generation fails repeatedly.

### 2.4 Advertising as a business

There is no advertising anywhere: the advert type, table, and picker were removed.
The station says "we'll be right back" in its own voice over music it owns.

- **Blocks:** selling anything. No campaigns, targeting, scheduling, reporting, or
  proof a slot aired.
- **Done means:** a product decision about whether ads are a feature at all; the
  break liner is the seam.

### 2.5 Production shape

Deployment is one development compose file. The CDN design — 2-second manifest
caching, request collapsing, 0.5 req/s origin cap per station — exists as prose in
[../archive/hls-migration-plan-2026-09.md](../archive/hls-migration-plan-2026-09.md)
and as configuration nowhere.

- **Blocks:** the economics the architecture was chosen for. Without edge caching,
  every listener is an origin request.
- **Done means:** an edge config checked in (or documented as a manual step), a
  production compose or manifest, and a backup/retention plan for Postgres and the
  media bucket.

### 2.6 No infrastructure as code

There is no Terraform in this repository. The app creates its own bucket at boot:
`storage.service.ts` issues `CreateBucketCommand` and a public-read policy. The two
buckets the media phase needs exist only in the test compose and in prose.

This is deliberate for the TTS lab: **Modal apps are Python, not Terraform**, and
RunPod is a pod. The community Terraform provider manages Modal environments,
secrets, volumes, dicts, and queues, but not functions or apps. Do not add Terraform
for the app without a concrete provisioning need.

- **Blocks:** provisioning a real environment and the credential split that goes
  with it. An app that creates buckets needs bucket-create credentials, which a
  running station should never hold.
- **Done means:** infrastructure declared outside this repository — both buckets,
  policies, and a runtime credential that can read/write objects but not create or
  re-policy — and a boot health check that fails loudly when the bucket is missing.

### 2.7 No deploy pipeline and no rollback

`ci.yml` runs the gate and the Tier 1 Docker suites (migrated to the current contracts;
see 2.8). Nothing promotes a build: no migrate, manifest promote, seed, or boot. The
environment variables those steps need are not written down anywhere.

- **Blocks:** shipping. The media path has only run inside the test stack, where the
  compose file supplies every value.
- **Done means:** a workflow that migrates, promotes the library, seeds it, starts
  the app against a real environment, and a rollback that is written down and tried
  once. The station is append-only, so pointing at an older manifest and re-running
  is the whole rollback.

### 2.8 Tier 1 Docker acceptance now uses the current contracts (migrated)

`npm run gate` is green (127 suites / 1,246 tests plus CLI 7 suites / 43 tests).
Tier 1's nine black-box suites and its deterministic mocks are migrated:
`deployment/mocks/model-server.mts` serves the typed gate and writer/reviewer structured calls,
`deployment/mocks/content-server.mts` serves RSS and media, and
`deployment/mocks/fetcher-server.mts` serves Reddit fixtures. Compose and
`deployment/tests/tier1.env` use the `GATE_LLM_*`, `WRITER_LLM_*` and `REVIEWER_LLM_*` paths, and the suites
exercise line-up fill, story pick/hold/air, claims, the news path, audio storage and
continuity refusal against the real app, workers, database and storage. `StoryMatchService` is now an active
cache: grouping reuses current-version positive and complete negative outcomes,
persists fresh negative method rows, and Tier 1 checks those rows reach
PostgreSQL. Stored model image input is also implemented: writer and reviewer roles get
image content when their explicit role vision model is configured, and the
mock gate receives stored bytes under `GATE_LLM_IMAGE_INPUT=true`; Tier 1 seeds
a stored PNG and checks all three roles receive image parts on every call.

The legacy Tier 2 script-generation probes
(`deployment/tests/contracts/llm-contract.ts` and
`deployment/tests/tools/record-llm-fixtures.ts`) were removed with their APIs;
`run-contract-tests.sh` runs only the reddit and voice probes.

- **Still not accepted by Tier 1:** provider fidelity and real TTS quality.
  Exact, perceptual-hash, OCR-text and local-feature image matching are
  implemented and covered by unit tests. The full Tier 1 stack is green with
  runner `tesseract-ocr` + `tesseract-ocr-data-eng`, the regenerated baseline
  migration, grouping assertion `v4` and the OpenCV.js WASM dependency. Tier 1
  verifies runtime and integration, not OCR or local-feature behaviour (covered
  by real-fixture unit tests). The voice mock replays a fixed placeholder
  recording and model vision is the deterministic mock; a green run is not
  evidence for those gaps.
- **Done means (remaining):** real-provider Tier 2 contract coverage where it is
  worth the cost, and closing the locked TTS engine gap tracked in 2.9 and §3.

### 2.9 OCR and local-feature image matching (perceptual-hash, OCR and local-feature stages implemented)

The locked grouping design has perceptual-hash, OCR and local-feature image
matching. The perceptual-hash stage is implemented: capture decodes stored
PNG/JPEG bytes into a 64-bit dHash, persists it as nullable
`post_media.perceptual_hash`, and grouping aligns fingerprints in gallery order
after exact and text evidence using the calibrated cutoff. The OCR stage is
implemented: capture runs local `tesseract` over PNG/JPEG bytes via stdin/stdout
TSV (8 MP/2,000-char caps, 5 s timeout, 0.6 mean-confidence floor), normalizes
NFKC/lowercase alphanumeric words and persists nullable `post_media.ocr_text` /
`post_media.ocr_confidence`; missing engine/data, timeouts, low confidence,
noise and legacy/null rows store/produce no OCR evidence and never fail capture.
Grouping compares OCR token sets for same-kind items in ordered unique gallery
order after exact/perceptual evidence, requiring confidence >= 0.6, >= 20
normalized chars, >= 3 tokens, token-set Jaccard >= 0.6 and the gallery overlap
threshold. Limits: English `eng` only; rotated or heavily cropped screenshots
with unreadable text do not match through OCR; no semantic equivalence and
repeated boilerplate above the minimum can still match.
Production runner prerequisites: Alpine `tesseract-ocr` and
`tesseract-ocr-data-eng` installed at image build time (no request-time
network); unit tests bundle deterministic rendered fixtures and Apache-2.0
English traineddata but still need a local `tesseract` binary. The
local-feature stage is implemented: capture runs OpenCV.js ORB (npm
`@techstark/opencv-js@5.0.0-release.1`, local WASM, no runtime network/native
build) over stored PNG/JPEG bytes with 4 MB input, 8 MP, 500 stored features,
32-byte descriptors, 65,536-char payload and 5 s WASM-init caps; the canonical
`orb256-v1:<json>` payload holds coordinates plus base64 descriptors (no pixels)
in nullable `post_media.local_features`, while GIF/WebP, blank/low-texture,
corrupt, missing-module, timeout or legacy rows stay null without failing
capture. Grouping aligns ordered unique gallery entries, ratio-tests both
directions at 0.75 inclusive, keeps one-to-one candidates, verifies a
deterministic orientation-preserving similarity transform (rotation, uniform
scale, translation) at 3 px tolerance and requires at least 12 inliers, then
applies the gallery overlap threshold under current grouping version `v4`
(`v3` rows invalidate). Limits: no reflection or perspective model, texture-poor
or very small regions can miss the inlier floor, extraction is synchronous and
bounded by caps rather than preemptible, and there is no backfill. Stored image
bytes are passed to gate/writer/reviewer models that accept image input (see
2.8).

- **Blocks:** the locked Libra/OpenVoice TTS engine remains open; image matching
  is now implemented through all four stages; the regenerated v4 baseline and
  runner OCR packages are accepted by the green Tier 1 stack.
- **Done means:** image matching is complete with calibrated fixtures and
  updated tests. OCR and local-feature behaviour is covered by real-fixture
  unit tests while the full Tier 1 stack verifies runtime and integration. No
  image backfill is required because databases are rebuilt from the generated
  baseline.

## 3. External dependencies with lead time

### 3.1 The speech engine

`voice-service` synthesizes with `msedge-tts` — Microsoft's consumer Edge endpoint.
Its current placeholder role map in `voice-service/src/voices.ts` covers
Nina/Sam/Bob/Caller/Station with a placeholder caller pool. No reporter voice
map or continuity exists. The app receives rotating caller voice ids from the
response; reporter continuity remains a v2 idea only.

- **Blocks:** commercial use. The msedge mapping is unofficial, carries no licence
  and no SLA, and can change or disappear.
- **Done means:** the locked self-hosted engine behind the same
  `POST /synthesize` contract, with duration measured from the audio and the
  role/continuity behaviour preserved.
- **Current work:** pipeline locked to **Libra-TTS + OpenVoice V2**; see
  [../tts/README.md](../tts/README.md) and [../tts/pipeline.md](../tts/pipeline.md).
  Hosts are Nina + Sam (call-in talk show) and Bob (news); callers use a derived
  pool built from the eight Libra base voices. The field reporter is deferred to
  v2 and is not part of the MVP code.
  ([../tts/cast.md](../tts/cast.md)). Base samples and approved quality gates
  exist; the derived manifest, batch runner, and `voice-service` wiring are next.

### 3.2 Reddit access

Scraping is anonymous, through browserless, from whatever IP the host has. There are
no Reddit credentials anywhere.

- **Blocks:** reliability. Datacenter IPs are widely blocked/rate-limited; the Tier 2
  probe passes from a developer machine and SKIPs when Reddit is unreachable.
- **Done means:** a deliberate choice between a Reddit API application and proxies
  per fetcher pair, plus the pacer's one-fetcher-per-egress-IP rule in deployment.

### 3.3 The language model

Model calls are split by role and share the `LlmProvider` adapter registry in
`src/infrastructure/llm/llm-provider.ts`. The built-in adapter uses the official
`@ai-sdk/deepseek` provider. `LLM_PROVIDER` selects the adapter (default
`deepseek`); gate, writer and reviewer can each override it. They read
`GATE_LLM_API_KEY`, `GATE_LLM_BASE_URL`, `GATE_LLM_MODEL` and, for image-bearing
calls, `GATE_LLM_VISION_MODEL`, each falling back to the matching `LLM_*`
setting. `.env.example` uses DeepSeek's API URL and `deepseek-chat`; image input
stays off until both `GATE_LLM_IMAGE_INPUT=true` and a vision model allowed by
the selected adapter are set. Writer and reviewer calls use the same provider
registry behind the injected `ScriptModel` interface; their `WRITER_LLM_*` and
`REVIEWER_LLM_*` settings include the provider, model, key and base URL.
The adapter contract, add-provider steps and limits are in
[architecture.md](../architecture.md#model-provider-boundary).

- **Blocks:** predictable cost and availability. There is no live-provider
  contract test; a gate outage leaves the story open and retries later, and a
  script-model provider outage stops the slot fill and releases its holds.
- **Done means:** a paid first-party provider (or per-role providers) with a
  contract test, which is also when the deferred second-provider fallback becomes
  worth building.

## Deliberately not on this list

- **The black-box Docker suites stay black box**; when migrated they are not ported
  to in-process spec style.
- **The paid tier runs on pull requests only** — no nightly, no pre-release schedule.
- **One fetcher container**, because it is the pacing point. Scaling means another
  pair with its own egress IP.
- **No startup check for model configuration.** Missing gate or role model
  settings fail at the first call that needs them, and a model retired while the
  app runs fails then too.
- **No invented fallback script** when generation fails: the queue plays filler.
- **Per-slice READMEs stay deleted.** Behaviour duplicated in prose drifts; code and
  `docs/` are where it belongs.

## Next step

Migrate Tier 1 to the new contracts (2.8) and build the missing mocks, so the
content pipeline has end-to-end acceptance beyond the unit gate. In parallel, put a
real listener on a real station: the section 1 items, an edge config from 2.5, and
a browser or phone pointed at a public channel. That is the only check that
exercises the product the way a listener does, and it forces the two decisions with
real lead time — Reddit access (3.2) and the locked voice pipeline (3.1).

## Related

- [../content-pipeline-low-level-design.md](../content-pipeline-low-level-design.md)
  — slice status and remaining validation gaps.
- [../tts/pipeline.md](../tts/pipeline.md) — locked pipeline, runner, and GPU cost.
- [../tts/quality-gates.md](../tts/quality-gates.md) — approved TTS gates.
- [../archive/plan-browserless-scrape-queue-2026-11.md](../archive/plan-browserless-scrape-queue-2026-11.md)
  — completed browserless/durable-queue implementation.
