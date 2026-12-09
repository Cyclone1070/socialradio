# Agent guide

Read [docs/README.md](docs/README.md) first. It is the map; the code is the authority.

## Canonical docs

| Topic | Doc |
|---|---|
| Architecture and placement | [docs/architecture.md](docs/architecture.md) |
| Script format and validation | [docs/script-format.md](docs/script-format.md) |
| Reddit ingestion | [docs/reddit.md](docs/reddit.md), [reddit-fetcher/README.md](reddit-fetcher/README.md) |
| TTS state and models | [docs/tts/README.md](docs/tts/README.md), [docs/tts/models.md](docs/tts/models.md) |
| GPU/Modal/RunPod runbook | [docs/tts/gpu-runbook.md](docs/tts/gpu-runbook.md) |
| Scaling | [docs/operations/scaling.md](docs/operations/scaling.md) |
| Remaining work | [docs/operations/roadmap.md](docs/operations/roadmap.md) |
| History only | [docs/archive/README.md](docs/archive/README.md) |

## Rules

- **Code wins.** If a doc disagrees with the code, fix the doc. Do not add a second
  current doc for the same topic.
- **Archive is not current.** Do not use `docs/archive/` as a source of truth.
- **One current doc per topic.** Superseded material goes to the archive with a
  status banner.
- **Cite paths and symbols**, not paraphrases: `src/script/script.service.ts`
  (`ALLOWED_SPEAKERS`), `src/channel/queue.service.ts`
  (`RUNWAY_LOW_WATER_SECONDS`).
- **Do not duplicate exact lists** that already live in code; describe invariants.
- **Mark estimates.** Only 4090 TTS throughput is locally measured; L4/A100/H100
  numbers are planning estimates.
- **English only** for the Late Line TTS auditions. Do not add Chinese-market,
  Japanese, or Korean voices to an English cast.
- **No Terraform for Modal.** Modal apps are Python and deploy with `modal deploy`.
  The community Terraform provider does not manage functions/apps.
- **Do not put RunPod Community in front of paying customers.** Use Secure; use a
  hyperscaler if a contractual SLA is required.

## Commands

```sh
npm run gate
sh deployment/tests/run-docker-test.sh all
sh deployment/tests/run-contract-tests.sh
```

For docs-only changes, verify that every referenced path and symbol still exists.
Update the "Last verified" date when you re-check a doc against the code.
