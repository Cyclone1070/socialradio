# SocialRadio docs

**Main docs:** open [index.html](index.html) for the docs home. The locked content-pipeline decisions are in [content-pipeline-decisions.md](content-pipeline-decisions.md), the explainer in [content-pipeline.html](content-pipeline.html), and the build plan in [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md). This README stays the reference map for implementation detail; the code is the authority.

Last verified against the repository: **2026-12-15**; Reddit docs re-checked **2026-12-16**; the content-pipeline decisions, design and build plan re-checked **2026-12-17**.

## Current decisions

| Topic | Decision | Canonical doc |
|---|---|---|
| Runtime architecture | Nest app, fetcher and voice sidecars, durable scrape worker | [architecture.md](architecture.md) |
| Script format | Three voices: Dave, Sarah, Caller; four-stage outline; 5-turn minimum | [script-format.md](script-format.md) |
| Reddit ingestion | Rendered browser DOM by default; per-source Top/Controversial comment order; experimental embed behind a flag | [reddit.md](reddit.md) |
| Content pipeline decisions | Locked: exact identity → MinHash/LSH + SimHash → image matching; no embeddings, rerankers or LLM close-call judge in v1 (deferred research recorded); Pi writer/reviewer; media and video policy | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Content pipeline design | One shared grouping pipeline for all items (same-kind comparison only); call-in sources are Reddit only, news sources are RSS feeds only; news needs no stockpile | [content-pipeline.html](content-pipeline.html) |
| Production TTS | `voice-service` still runs `msedge-tts`; this is a placeholder, not the locked engine | [tts/README.md](tts/README.md) |
| TTS pipeline | **Locked:** Libra-TTS base voices + OpenVoice V2 derived voices | [tts/pipeline.md](tts/pipeline.md) |
| TTS cast | Hosts **Nina + Sam** (talk show), **Bob** (news); derived guest/caller pool from the 8 Libra base voices | [tts/cast.md](tts/cast.md) |
| TTS quality gates | Approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, listening | [tts/quality-gates.md](tts/quality-gates.md) |
| Multi-instance | App instances are safe; one fetcher per egress IP | [operations/scaling.md](operations/scaling.md) |

## Read by task

| If you are... | Read |
|---|---|
| New to the repo | [../README.md](../README.md), then [architecture.md](architecture.md) |
| Reviewing what was decided for the content pipeline | [content-pipeline-decisions.md](content-pipeline-decisions.md) |
| Understanding the content flow and slot kinds | [content-pipeline.html](content-pipeline.html) (interactive) |
| Planning or building the content pipeline | [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) |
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
3. **Cite the authority.** Use a path and symbol, not a paraphrase: `src/script/script.service.ts` (`ALLOWED_SPEAKERS`), `src/channel/queue.service.ts` (`RUNWAY_LOW_WATER_SECONDS`).
4. **Do not duplicate the code.** Describe invariants and decisions; leave exact lists to the source.
5. **Mark estimates.** Measured numbers and inferred numbers must be distinguishable.
6. **Archive is not current.** Files under `docs/archive/` explain history; they do not describe today's behaviour.

## Verification status

| Doc | Verified against |
|---|---|
| [architecture.md](architecture.md) | `src/architecture.spec.ts`, `src/channel/*`, `deployment/docker/docker-compose.yml` |
| [script-format.md](script-format.md) | `src/script/script.service.ts`, `src/script/opening.ts`, `src/script/*.spec.ts` |
| [reddit.md](reddit.md) | `reddit-fetcher/src/*`, `reddit-fetcher/README.md`, `src/content/content.controller.ts`, compose env |
| [content-pipeline-decisions.md](content-pipeline-decisions.md) | Locked design record; implementation mapping lives in the build plan |
| [content-pipeline-low-level-design.md](content-pipeline-low-level-design.md) | `src/architecture.spec.ts`, `src/channel/*`, `src/content/*`, `src/script/*`, `src/infrastructure/database/*`; locked design, build plan not implemented |
| [tts/README.md](tts/README.md), [tts/cast.md](tts/cast.md) | `tts/base-voices/manifest.json`; `voice-service/src/voices.ts` (still msedge) |
| [tts/pipeline.md](tts/pipeline.md) | `tts/pipeline/libra_base_voices.py`, `tts/pipeline/openvoice_runner.py`; measured run 2026-12-15 |
| [tts/quality-gates.md](tts/quality-gates.md) | `tts/quality/check_clip.py`, `tts/quality/gate/config.json`, `tts/quality/gate/validation.json`, `tts/quality/libra_terminal_gate.py`, `tts/base-voices/terminal-gate.json` |
| [operations/scaling.md](operations/scaling.md) | Queue/lease code; Docker suites 01, 05, 07, and 08 under `deployment/tests/suites/` |
| [operations/roadmap.md](operations/roadmap.md) | Controllers, `src/main.ts`, `voice-service`, `.env.example`, CI |

## Verification commands

```sh
npm run gate                                  # format + lint + tsc + unit tests
sh deployment/tests/run-docker-test.sh all    # full stack against mocks
sh deployment/tests/run-contract-tests.sh     # real-boundary probes
```

For docs-only changes, at minimum verify every referenced path still exists and every code symbol still exists. TTS gates are separate from `npm run gate`; see [tts/quality-gates.md](tts/quality-gates.md). The current docs were checked against the code on 2026-12-15; Reddit ingestion was re-checked on 2026-12-16; the content-pipeline decisions, design and low-level build plan were re-checked on 2026-12-17.
