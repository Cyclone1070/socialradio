# SocialRadio docs

Start here. This directory is the map; the code is the authority.

Last verified against the repository: **2026-12-09**.

## Current decisions

| Topic | Decision | Canonical doc |
|---|---|---|
| Runtime architecture | Nest app, fetcher and voice sidecars, durable scrape worker | [architecture.md](architecture.md) |
| Script format | Three voices: Dave, Sarah, Caller; four-stage outline; 5-turn minimum | [script-format.md](script-format.md) |
| Reddit ingestion | Rendered browser DOM by default; experimental embed behind a flag | [reddit.md](reddit.md) |
| Production TTS | `voice-service` still uses `msedge-tts`; this is a placeholder, not a licensed engine | [tts/README.md](tts/README.md) |
| Late Line TTS experiments | Qwen3-TTS quality bar, IndexTTS clone, VoxCPM2 candidate; English only | [tts/README.md](tts/README.md) |
| GPU plan | Modal credit for demos, RunPod Community for non-critical batch, RunPod Secure for paid, GCP L4 as fallback | [tts/gpu-runbook.md](tts/gpu-runbook.md) |
| Infrastructure as code | No Terraform for Modal; the Modal app is Python. RunPod is a pod, not Terraform-managed | [tts/gpu-runbook.md](tts/gpu-runbook.md) |
| Multi-instance | App instances are safe; one fetcher per egress IP | [operations/scaling.md](operations/scaling.md) |

## Read by task

| If you are... | Read |
|---|---|
| New to the repo | [../README.md](../README.md), then [architecture.md](architecture.md) |
| Changing a feature slice or adding a file | [architecture.md](architecture.md) |
| Touching the script prompts or validation | [script-format.md](script-format.md) |
| Changing Reddit scraping | [reddit.md](reddit.md) and [../reddit-fetcher/README.md](../reddit-fetcher/README.md) |
| Choosing or benchmarking TTS | [tts/README.md](tts/README.md), [tts/models.md](tts/models.md) |
| Renting a GPU or deploying Modal | [tts/gpu-runbook.md](tts/gpu-runbook.md) |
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
| [reddit.md](reddit.md) | `reddit-fetcher/src/*`, `reddit-fetcher/README.md`, compose env |
| [tts/README.md](tts/README.md) | `voice-service/src/voices.ts`, `tts-runs/out/*/meta.json`, `tts-runs/refs/` |
| [tts/gpu-runbook.md](tts/gpu-runbook.md) | Provider pricing pages linked in that doc; 4090 throughput from the render harness |
| [operations/scaling.md](operations/scaling.md) | Queue/lease code; Docker suites 01, 05, 07, and 08 under `deployment/tests/suites/` |
| [operations/roadmap.md](operations/roadmap.md) | Controllers, `src/main.ts`, `voice-service`, `.env.example`, CI |

## Verification commands

```sh
npm run gate                                  # format + lint + tsc + unit tests
sh deployment/tests/run-docker-test.sh all    # full stack against mocks
sh deployment/tests/run-contract-tests.sh     # real-boundary probes
```

For docs-only changes, at minimum verify every referenced path still exists and every code symbol still exists. The current docs were checked against the code on 2026-12-09.
