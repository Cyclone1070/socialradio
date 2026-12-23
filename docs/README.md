# SocialRadio docs

**Main docs:** open [index.html](index.html) for the docs home. The locked content-pipeline decisions are in [content-pipeline-decisions.md](content-pipeline-decisions.md), the explainer in [content-pipeline.html](content-pipeline.html), and the low-level design plus implementation status in [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md). This README stays the reference map for implementation detail; the code is the authority.

Last verified against the repository: **2026-12-23**.

**Field reporter — removed from the MVP code on 2026-12-20 (script contract v2).** It is a v2 idea only: no reporter field, speaker, story choice, voice map or voice continuity remains. See [content-pipeline-decisions.md](content-pipeline-decisions.md).

## Current decisions

| Topic | Decision | Canonical doc |
|---|---|---|
| Runtime architecture | Nest app, fetcher and voice sidecars, durable scrape worker, poll-only pipeline worker | [architecture.md](architecture.md) |
| Prompt system | Current writer, reviewer and Jev story-gate prompts, versions, review loop and gate state | [prompts.md](prompts.md) |
| Script format | v2 strict turn schema with delivery; AI SDK writer/reviewer loop with independent structured calls; call-in cast Nina/Sam/Caller; news cast Bob only; 5-turn minimum and duration word budget; version-2 stored document | [script-format.md](script-format.md) |
| Reddit ingestion | Rendered browser DOM by default; per-source Top/Controversial comment order; experimental embed behind a flag | [reddit.md](reddit.md) |
| Content pipeline decisions | Locked: exact identity → MinHash/LSH + SimHash → image matching; no embeddings, rerankers or LLM close-call judge in v1 (deferred research recorded); AI SDK writer/reviewer; media and video policy | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Content pipeline implementation | Story slice, line-up, RSS/media/link capture, typed gate, AI SDK writer/reviewer loop and `story_match` evidence cache implemented (slices 0–3); Tier 1 suites and mocks migrated to those contracts; exact, perceptual-hash, local OCR-text and local-feature (ORB/OpenCV.js WASM) image matching implemented (OCR needs `tesseract` runtime); locked TTS renderer boundary implemented and live-smoke tested (listening pending) | [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) |
| Production TTS | `voice-service` loads the immutable 27-voice catalogue and calls the locked `libra-openvoice-v2` HTTP worker; 3 hosts direct, 24-id rotating derived caller pool; no implicit msedge fallback | [tts/README.md](tts/README.md) |
| TTS pipeline | **Locked:** Libra-TTS base voices + OpenVoice V2 derived voices | [tts/pipeline.md](tts/pipeline.md) |
| TTS cast | Hosts **Nina + Sam** (talk show), **Bob** (news); derived guest/caller pool from the 8 Libra base voices | [tts/cast.md](tts/cast.md) |
| TTS quality gates | Approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, listening | [tts/quality-gates.md](tts/quality-gates.md) |
| Multi-instance | App and pipeline workers are safe; one fetcher per egress IP; holds are scoped to the buffer claim | [operations/scaling.md](operations/scaling.md) |

The complete current writer, reviewer and Jev story-gate prompts are in [prompts.md](prompts.md), with an interactive HTML version at [prompts.html](prompts.html).

## Read by task

| If you are... | Read |
|---|---|
| New to the repo | [../README.md](../README.md), then [architecture.md](architecture.md) |
| Reviewing what was decided for the content pipeline | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Understanding the content flow and slot kinds | [content-pipeline.html](content-pipeline.html) (interactive) |
| Checking what the content pipeline built or what remains | [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) |
| Changing a feature slice or adding a file | [architecture.md](architecture.md) |
| Touching the script prompts or validation | [prompts.md](prompts.md) · [prompts.html](prompts.html) · [script-format.md](script-format.md) |
| Changing Reddit scraping | [reddit.md](reddit.md) and [../reddit-fetcher/README.md](../reddit-fetcher/README.md) |
| Working on TTS or listening to voices | [tts/README.md](tts/README.md), [tts/cast.md](tts/cast.md), [tts/pipeline.md](tts/pipeline.md), [tts/provider-boundary.md](tts/provider-boundary.md) |
| Running or changing TTS quality gates | [tts/quality-gates.md](tts/quality-gates.md) |
| Sizing the monthly TTS GPU bill | [tts/pipeline.md](tts/pipeline.md#cost) |
| Managing the music/break-liner library | [../media-tools/library/README.md](../media-tools/library/README.md) |
| Scaling the app or debugging claims | [operations/scaling.md](operations/scaling.md) |
| Looking for unfinished work | [operations/roadmap.md](operations/roadmap.md) |
| Running or auditing tests / handing over | [testing.md](testing.md) |
| Looking for old reasoning | [archive/README.md](archive/README.md) |

## Rules for docs

1. **One current doc per topic.** Superseded material goes to `docs/archive/`, not into a second current file.
2. **Code wins.** If a doc and the code disagree, the code is right; fix the doc and update the verified date.
3. **Cite the authority.** Use a path and symbol, not a paraphrase: `src/story/story-picker.service.ts` (`pickForSlot`), `src/channel/queue.service.ts` (`RUNWAY_LOW_WATER_SECONDS`).
4. **Do not duplicate the code.** Describe invariants and decisions; leave exact lists to the source.
5. **Mark estimates.** Measured numbers and inferred numbers must be distinguishable.
6. **Archive is not current.** Files under `docs/archive/` explain history; they do not describe today's behaviour.

## Verification status

See [testing.md](testing.md) for the exact QA tiers, commands, exit codes and the 2026-12-23 audit evidence.

| Doc | Verified against |
|---|---|
| [architecture.md](architecture.md) | `src/architecture.spec.ts`, `src/channel/*`, `src/story/*`, `src/script/*`, `deployment/docker/docker-compose.yml` |
| [prompts.md](prompts.md) | `src/script/writers/writer-prompts.ts`, `src/script/reviewer/reviewer-prompts.ts`, `src/story/prompts/story-gate.prompt.ts`, `src/script/script-writing.orchestrator.ts` |
| [script-format.md](script-format.md) | `src/script/types/script.schema.ts`, `src/script/script-validator.ts`, `src/script/script-writing.orchestrator.ts`, `src/script/script-review-policy.ts`, `src/script/script-document.ts`, `src/script/writers/writer-prompts.ts`, `src/script/reviewer/*`, `src/infrastructure/llm/script-model.ts`, `src/story/types/story.types.ts` |
| [reddit.md](reddit.md) | `reddit-fetcher/src/*`, `reddit-fetcher/README.md`, `src/content/content.controller.ts`, compose env |
| [content-pipeline-decisions.md](content-pipeline-decisions.md) | Locked design record, with implementation status and gaps noted against `src/story/*`, `src/script/*`, `src/channel/*` |
| [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) | `src/architecture.spec.ts`, `src/channel/*`, `src/content/*`, `src/story/*`, `src/script/*`, `src/infrastructure/*`, `src/infrastructure/database/*`, `deployment/mocks/*`; implemented in code (exact/perceptual/OCR/local-feature image matching implemented; TTS renderer boundary implemented; OCR/OpenCV.js runtime and local-feature limits noted) |
| [tts/README.md](tts/README.md), [tts/cast.md](tts/cast.md) | `tts/base-voices/manifest.json`, `tts/derived/manifest.json`, `voice-service/catalog/voice-catalog.json`; `voice-service/src/voice-catalog.ts`, `voices.ts`, `speech-plan.ts`; `src/voice/voice.contract.spec.ts`; `src/voice/types/audio.types.ts` (accepted `Script` and `TalkData`, per-turn delivery); no reporter role or voice field |
| [tts/pipeline.md](tts/pipeline.md) | `tts/renderer/*`, `tts/derived/*`, `tts/pipeline/libra_base_voices.py`, `voice-service/src/synthesizer.ts`; live transport smoke 2026-12-21; earlier measured run 2026-12-15 |
| [tts/provider-boundary.md](tts/provider-boundary.md) | Implemented boundary: `voice-service/src/speech-renderer.ts`, `speech-renderer-config.ts`, providers and `tts/renderer/*`; live health/auth/render smoke 2026-12-21 |
| [tts/quality-gates.md](tts/quality-gates.md) | `tts/quality/check_clip.py`, `tts/quality/gate/config.json`, `tts/quality/gate/validation.json`, `tts/quality/libra_terminal_gate.py`, `tts/base-voices/terminal-gate.json` |
| [operations/scaling.md](operations/scaling.md) | `src/infrastructure/lease/claim-lease.ts`, `src/channel/pipeline-worker.service.ts`, `src/channel/queue.service.ts`, `src/channel/slot-filler.service.ts`, `src/story/story-cleanup.service.ts`, `src/story/story.constants.ts`, `src/content/rss-collector.service.ts`, `src/content/link-snapshot.service.ts` |
| [operations/roadmap.md](operations/roadmap.md) | Controllers, `src/main.ts`, `voice-service`, `.env.example`, `deployment/`, CI |

**Known validation gaps (2026-12-23):**

- `npm run gate` passed on 2026-12-23 (129 suites / 1,240 tests + CLI 7 suites / 43 tests). Tier 1 has nine
  black-box suites against the real app, workers, database and storage, with deterministic mocks
  under `deployment/mocks/` for the typed gate and writer/reviewer models, RSS/article/media fetches, Reddit fetch
  and voice. A green Tier 1 run verifies those integration paths through mocks, not provider
  fidelity, Reddit reachability or real TTS quality. Tier 1 passed with the regenerated baseline
  migration, grouping cache `v4`, runner `tesseract-ocr` + `tesseract-ocr-data-eng` and the
  embedded OpenCV.js WASM dependency. Local-feature behaviour itself is covered by the unit gate
  with real rotated/cropped raster fixtures rather than a dedicated Tier 1 assertion.
  After the 2026-12-23 QA hardening, one full Tier 1 run passed 8/9; only 07 failed because three call-in fixtures were under the 600-character gate precheck minimum. Extending those fixtures made the isolated 07 pass. A final single all-nine run after that last fixture edit was not recorded. See [testing.md](testing.md).
- Tier 2 now runs `deployment/tests/contracts/llm-contract.ts` against the configured live
  model routes (writer/reviewer structured responses and the Jev decision), plus
  `reddit-contract.ts` and `voice-contract.ts`. `run-contract-tests.sh` exits 1 on a failed
  probe and 2 when a probe reports SKIP: an unavailable service is not a pass. These probes
  cannot establish model answer quality, TTS listening quality or production deployment
  readiness. On 2026-12-23 the live LLM probe passed all 8 checks; the Reddit and voice probes were skipped because local services were not running, so the runner exited 2 (INCOMPLETE).
- The locked Libra-TTS + OpenVoice V2 renderer is wired into `voice-service` through
  `VOICE_RENDERER=libra-openvoice-v2` and the authenticated Modal worker. The voice-service
  gate is green (11 suites / 94 tests) and Python renderer tests pass (33, in CI); live four-turn smokes at batch64 succeeded and
  returned the typed voice cast; batch64 is the worker path. An independent
  audit and its fixes are in [tts/audit-2026-12-21.md](tts/audit-2026-12-21.md); measured
  cold/warm costs are in [tts/pipeline.md](tts/pipeline.md#cost). Tier 1 still mocks
  the speech endpoint with `deployment/mocks/voice-server.mts` and its recordings, so it does
  not verify model quality. Human listening and the structural-v1/echo-comb gates for the new
  derived pool are not done.
- Grouping code implements exact identity, MinHash/SimHash near-duplicate text, exact stored
  image/gallery overlap, perceptual-hash image matching (`src/content/perceptual-hash.ts`,
  `src/story/grouping/perceptual-evidence.ts`) and local OCR-text matching
  (`src/content/ocr.ts`, `src/story/grouping/ocr-evidence.ts`). Capture computes a 64-bit dHash
  (`dhash64-v1:<16 hex>`) from stored PNG/JPEG bytes and persists it in nullable
  `post_media.perceptual_hash`; grouping aligns fingerprints in gallery order after exact and
  near-duplicate text evidence, with a 10-bit Hamming cutoff and the calibrated gallery overlap
  threshold. Capture also runs the local `tesseract` binary over PNG/JPEG bytes via stdin/stdout
  TSV (8 MP + 2,000-char caps, 5 s timeout, 0.6 mean-confidence floor, NFKC lowercase alphanumeric
  normalization) and persists nullable `post_media.ocr_text` / `post_media.ocr_confidence`.
  Grouping requires confidence ≥ 0.6, ≥ 20 normalized chars, ≥ 3 tokens, token-set Jaccard ≥ 0.6
  and the gallery overlap threshold, after exact/perceptual evidence. Missing engine/language
  data, timeouts, low confidence, noise, GIF/WebP, corrupt or legacy/null rows safely produce no
  OCR evidence (no backfill); short/generic OCR strings are rejected by the minimum length/word
  count. Limitation: OCR is English (`eng`) only and cannot verify unreadable crops/rotations or
  semantic equivalence; repeated boilerplate above the minimum can still match. Local-feature
  matching is the final image stage (`src/content/local-features.ts`,
  `src/content/local-feature-matching.ts`, `src/story/grouping/local-feature-evidence.ts`):
  capture runs OpenCV.js ORB (npm `@techstark/opencv-js@5.0.0-release.1`, local WASM, no network)
  over stored PNG/JPEG bytes with bounded input bytes (4 MB), pixels (8 MP), 500 stored features,
  65,536-char payload, 32-byte descriptors and a 5 s one-time WASM-init timeout; derived payloads
  are versioned `orb256-v1:<json>`, stored in nullable `post_media.local_features` (no pixels),
  and GIF/WebP, blank/low-texture, corrupt, missing-module, timeout or legacy rows safely produce
  no evidence without failing capture. Grouping aligns ordered unique stored gallery entries,
  ratio-tests nearest neighbours from both sides at 0.75 inclusive, enforces one-to-one candidates,
  verifies a deterministic similarity transform (rotation, uniform scale, translation) at 3 px
  tolerance and requires at least 12 verified inliers, then applies the gallery overlap threshold
  (0.6). Limitations: orientation-preserving similarity only (no reflection or perspective),
  texture-poor/very small image regions may have too few keypoints, extraction is synchronous and
  bounded by pixel/feature caps rather than preemptible, and rows stored before this field stay
  null (no backfill). The TTS renderer boundary is implemented; see
  [tts/provider-boundary.md](tts/provider-boundary.md).
- OCR production runtime prerequisites: the runner image installs `tesseract-ocr` and
  `tesseract-ocr-data-eng` at build time (Alpine, no request-time network); host/unit tests need a
  local `tesseract` binary on `PATH` or `OCR_TESSERACT_PATH`, with bundled English traineddata in
  `src/content/__fixtures__/ocr/tessdata` (Apache-2.0). Optional env: `OCR_TESSERACT_PATH`,
  `OCR_TESSDATA_DIR`, `OCR_LANGUAGE`, `OCR_TIMEOUT_MS`. OCR failures never fail capture.
- Local-feature runtime prerequisite: the npm dependency `@techstark/opencv-js` (pinned
  `5.0.0-release.1`, Apache-2.0, embedded WASM) installs with the app and needs no native build,
  network or external binary; verified loading/ORB under Node 20. Optional env:
  `LOCAL_FEATURES_TIMEOUT_MS` bounds one-time WASM initialization (default 5000). Extraction
  failures never fail capture.
- Model image input is implemented. `storyImagePaths` keeps ordered unique stored raster references
  from included material; `ModelImageLoader` reads those objects, validates PNG/JPEG/GIF/WebP bytes,
  and skips unreadable objects without hiding the text material. The writer and reviewer send
  image content only through a route marked `capabilities.vision: true` in
  `config/config.json`; text-only routes and the gate are never given images. The story gate is TypeSafe Jev: one `state` and one `good_seed` Noul question
  with true/false criteria. It returns only a probability thresholded to a good/bad
  verdict, with no score, reason or image input. Writer/reviewer vision settings are
  unchanged. Tier 1 checks writer and reviewer image parts only.
- Model routes live in `config/config.json`. Each role (`writer`, `reviewer`,
  `story_gate`) has an ordered route array; a provider entry names an AI SDK
  package/factory and an `apiKeyEnvs` list. `ModelProviderLoader` dynamically
  loads provider packages, and `runModelFallback` tries each candidate in order
  with no vendor-specific classifier. Writer/reviewer are language models; the
  gate is a decision model. Compose mounts the config directory read-only into
  `app` and `pipeline-worker`, and the file is reread on each call. No provider
  adapter class is registered in source. See
  [architecture.md](architecture.md#model-provider-boundary).
- `story_match` is now a per-pass reusable evidence cache, not an HTTP endpoint or an LLM prompt
  cache. `StoryPrepService` prefetches outcomes for the current `GROUPING_METHOD_VERSION` inside
  its transaction; it reuses a cached positive winner or a complete refusal by `exact`, `image`,
  `minhash` and `simhash`, and recomputes missing, partial or other-version rows. Fresh
  non-matches persist a false row for each matcher, fresh matches persist the winning positive row,
  and a different method version ignores older rows (grouping version is `v4`). Unit tests cover
  reuse, partial-cache fallback and `v3` invalidation; the Tier 1 SQL assertion targets `v4`.
- The story claim-abort path is implemented through `StoryClaimOwnershipGuard` checkpoints in
  preparation, gating and the pipeline worker.

## Verification commands

```sh
npm run gate                                  # format + lint + tsc + unit tests + CLI
COMPOSE_BIN='podman compose' sh deployment/tests/run-docker-test.sh all  # Tier 1 (Docker: omit COMPOSE_BIN)
sh deployment/tests/run-contract-tests.sh     # Tier 2: live LLM, Reddit and voice probes (strict: SKIP exits 2)
```

For docs-only changes, at minimum verify every referenced path still exists and every code symbol
still exists. TTS gates are separate from `npm run gate`; see
[tts/quality-gates.md](tts/quality-gates.md). The current docs were checked against the code on
2026-12-23.