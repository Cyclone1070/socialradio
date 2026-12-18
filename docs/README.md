# SocialRadio docs

**Main docs:** open [index.html](index.html) for the docs home. The locked content-pipeline decisions are in [content-pipeline-decisions.md](content-pipeline-decisions.md), the explainer in [content-pipeline.html](content-pipeline.html), and the low-level design plus implementation status in [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md). This README stays the reference map for implementation detail; the code is the authority.

Last verified against the repository: **2026-12-18**.

## Current decisions

| Topic | Decision | Canonical doc |
|---|---|---|
| Runtime architecture | Nest app, fetcher and voice sidecars, durable scrape worker, poll-only pipeline worker | [architecture.md](architecture.md) |
| Script format | Pi writer/reviewer loop; call-in cast Nina/Sam/Caller, news cast Bob/Reporter when a reporter story is allowed; 5-turn minimum and duration word budget | [script-format.md](script-format.md) |
| Reddit ingestion | Rendered browser DOM by default; per-source Top/Controversial comment order; experimental embed behind a flag | [reddit.md](reddit.md) |
| Content pipeline decisions | Locked: exact identity → MinHash/LSH + SimHash → image matching; no embeddings, rerankers or LLM close-call judge in v1 (deferred research recorded); Pi writer/reviewer; media and video policy | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Content pipeline implementation | Story slice, line-up, RSS/media/link capture, typed gate, Pi writer/reviewer loop and `story_match` evidence cache implemented (slices 0–3); Tier 1 suites and mocks migrated to those contracts; exact, perceptual-hash and local OCR-text image matching implemented (OCR needs `tesseract` runtime); local-feature image matching and locked TTS remain open | [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) |
| Production TTS | `voice-service` uses an `msedge-tts` placeholder mapping for Nina/Sam/Bob/Caller/Reporter/Station; the locked Libra/OpenVoice engine is not integrated | [tts/README.md](tts/README.md) |
| TTS pipeline | **Locked:** Libra-TTS base voices + OpenVoice V2 derived voices | [tts/pipeline.md](tts/pipeline.md) |
| TTS cast | Hosts **Nina + Sam** (talk show), **Bob** (news); derived guest/caller pool from the 8 Libra base voices | [tts/cast.md](tts/cast.md) |
| TTS quality gates | Approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, listening | [tts/quality-gates.md](tts/quality-gates.md) |
| Multi-instance | App and pipeline workers are safe; one fetcher per egress IP; holds are scoped to the buffer claim | [operations/scaling.md](operations/scaling.md) |

## Read by task

| If you are... | Read |
|---|---|
| New to the repo | [../README.md](../README.md), then [architecture.md](architecture.md) |
| Reviewing what was decided for the content pipeline | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Understanding the content flow and slot kinds | [content-pipeline.html](content-pipeline.html) (interactive) |
| Checking what the content pipeline built or what remains | [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) |
| Changing a feature slice or adding a file | [architecture.md](architecture.md) |
| Touching the script prompts or validation | [script-format.md](script-format.md) |
| Changing Reddit scraping | [reddit.md](reddit.md) and [../reddit-fetcher/README.md](../reddit-fetcher/README.md) |
| Working on TTS or listening to voices | [tts/README.md](tts/README.md), [tts/cast.md](tts/cast.md), [tts/pipeline.md](tts/pipeline.md) |
| Running or changing TTS quality gates | [tts/quality-gates.md](tts/quality-gates.md) |
| Sizing the monthly TTS GPU bill | [tts/pipeline.md](tts/pipeline.md#cost) |
| Scaling the app or debugging claims | [operations/scaling.md](operations/scaling.md) |
| Looking for unfinished work | [operations/roadmap.md](operations/roadmap.md) |
| Looking for old reasoning | [archive/README.md](archive/README.md) |

## Rules for docs

1. **One current doc per topic.** Superseded material goes to `docs/archive/`, not into a second current file.
2. **Code wins.** If a doc and the code disagree, the code is right; fix the doc and update the verified date.
3. **Cite the authority.** Use a path and symbol, not a paraphrase: `src/story/story-picker.service.ts` (`pickForSlot`), `src/channel/queue.service.ts` (`RUNWAY_LOW_WATER_SECONDS`).
4. **Do not duplicate the code.** Describe invariants and decisions; leave exact lists to the source.
5. **Mark estimates.** Measured numbers and inferred numbers must be distinguishable.
6. **Archive is not current.** Files under `docs/archive/` explain history; they do not describe today's behaviour.

## Verification status

| Doc | Verified against |
|---|---|
| [architecture.md](architecture.md) | `src/architecture.spec.ts`, `src/channel/*`, `src/story/*`, `src/script/*`, `deployment/docker/docker-compose.yml` |
| [script-format.md](script-format.md) | `src/script/script-validator.ts`, `src/script/script-writing.orchestrator.ts`, `src/script/writers/writer-prompts.ts`, `src/script/reviewer/*`, `src/script/script-parser.ts`, `src/script/pi-model-config.ts`, `src/story/types/story.types.ts` |
| [reddit.md](reddit.md) | `reddit-fetcher/src/*`, `reddit-fetcher/README.md`, `src/content/content.controller.ts`, compose env |
| [content-pipeline-decisions.md](content-pipeline-decisions.md) | Locked design record, with implementation status and gaps noted against `src/story/*`, `src/script/*`, `src/channel/*` |
| [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) | `src/architecture.spec.ts`, `src/channel/*`, `src/content/*`, `src/story/*`, `src/script/*`, `src/infrastructure/*`, `src/infrastructure/database/*`, `deployment/mocks/*`; implemented in code (exact/perceptual/OCR image matching implemented; local-feature matching and TTS open; OCR runtime prerequisites noted) |
| [tts/README.md](tts/README.md), [tts/cast.md](tts/cast.md) | `tts/base-voices/manifest.json`; `voice-service/src/voices.ts` (placeholder msedge role mapping); app-side reporter continuity in `src/channel/slot-filler.service.ts` and `src/voice/audio.service.ts` |
| [tts/pipeline.md](tts/pipeline.md) | `tts/pipeline/libra_base_voices.py`, `tts/pipeline/openvoice_runner.py`; measured run 2026-12-15 |
| [tts/quality-gates.md](tts/quality-gates.md) | `tts/quality/check_clip.py`, `tts/quality/gate/config.json`, `tts/quality/gate/validation.json`, `tts/quality/libra_terminal_gate.py`, `tts/base-voices/terminal-gate.json` |
| [operations/scaling.md](operations/scaling.md) | `src/infrastructure/lease/claim-lease.ts`, `src/channel/pipeline-worker.service.ts`, `src/channel/queue.service.ts`, `src/channel/slot-filler.service.ts`, `src/story/story-cleanup.service.ts`, `src/story/story.constants.ts`, `src/content/rss-collector.service.ts`, `src/content/link-snapshot.service.ts` |
| [operations/roadmap.md](operations/roadmap.md) | Controllers, `src/main.ts`, `voice-service`, `.env.example`, `deployment/`, CI |

**Known validation gaps (2026-12-18):**

- `npm run gate` is green (121 suites / 1,214 tests + CLI 7 suites / 43 tests). Tier 1 has nine
  black-box suites against the real app, workers, database and storage, with deterministic mocks
  under `deployment/mocks/` for the typed gate/Pi models, RSS/article/media fetches, Reddit fetch
  and voice. A green Tier 1 run verifies those integration paths through mocks, not provider
  fidelity, Reddit reachability, real TTS quality or the open local-feature image matching and TTS
  gaps below. Tier 1 passed in the updated runtime with `tesseract-ocr` + `tesseract-ocr-data-eng` in the
  runner image, the regenerated baseline migration and grouping cache `v3`.
- The Tier 2 script-generation probes were removed with their APIs:
  `deployment/tests/contracts/llm-contract.ts` and
  `deployment/tests/tools/record-llm-fixtures.ts` no longer exist. `run-contract-tests.sh` runs
  only `reddit-contract.ts` and `voice-contract.ts`.
- The locked Libra-TTS + OpenVoice V2 engine is still not integrated into `voice-service`; its
  `msedge-tts` role mapping (Nina/Sam/Bob/Caller/Reporter/Station) is a placeholder. Tier 1's
  `voice-server.mts` replays the placeholder msedge recording in `voice-service/fixtures/` and
  does not run either the locked engine or a production synthesizer.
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
  count. Limitation: OCR is English (`eng`) only and cannot verify crops/rotations or semantic
  equivalence; repeated boilerplate above the minimum can still match. The local-feature image
  stage is not implemented.
- OCR production runtime prerequisites: the runner image installs `tesseract-ocr` and
  `tesseract-ocr-data-eng` at build time (Alpine, no request-time network); host/unit tests need a
  local `tesseract` binary on `PATH` or `OCR_TESSERACT_PATH`, with bundled English traineddata in
  `src/content/__fixtures__/ocr/tessdata` (Apache-2.0). Optional env: `OCR_TESSERACT_PATH`,
  `OCR_TESSDATA_DIR`, `OCR_LANGUAGE`, `OCR_TIMEOUT_MS`. OCR failures never fail capture.
- Model image input is implemented. `storyImagePaths` keeps ordered unique stored raster references
  from included material; `ModelImageLoader` reads those objects, validates PNG/JPEG/GIF/WebP bytes,
  and skips unreadable objects without hiding the text material. The Pi writer and reviewer send
  image content only when the catalog model declares `image` input; text-only models are never
  given images. The typed gate sends bytes as AI SDK multimodal user content only when
  `GATE_LLM_IMAGE_INPUT` is truthy (operator confirms model support; default off). Tier 1 seeds a
  stored PNG and checks that gate, writer and reviewer calls receive image parts.
- `story_match` is now a per-pass reusable evidence cache, not an HTTP endpoint or an LLM prompt
  cache. `StoryPrepService` prefetches outcomes for the current `GROUPING_METHOD_VERSION` inside
  its transaction; it reuses a cached positive winner or a complete refusal by `exact`, `image`,
  `minhash` and `simhash`, and recomputes missing, partial or other-version rows. Fresh
  non-matches persist a false row for each matcher, fresh matches persist the winning positive row,
  and a different method version ignores older rows. Unit tests cover reuse and partial-cache
  fallback; Tier 1 asserts that fresh call-in comparisons store negative rows in PostgreSQL.
- The story claim-abort path is implemented through `StoryClaimOwnershipGuard` checkpoints in
  preparation, gating and the pipeline worker.

## Verification commands

```sh
npm run gate                                  # format + lint + tsc + unit tests + CLI
COMPOSE_BIN='podman compose' sh deployment/tests/run-docker-test.sh all  # Tier 1 (Docker: omit COMPOSE_BIN)
sh deployment/tests/run-contract-tests.sh     # Tier 2: reddit and voice probes only
```

For docs-only changes, at minimum verify every referenced path still exists and every code symbol
still exists. TTS gates are separate from `npm run gate`; see
[tts/quality-gates.md](tts/quality-gates.md). The current docs were checked against the code on
2026-12-18.
