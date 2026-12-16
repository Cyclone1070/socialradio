# Agent guide

Read [docs/README.md](docs/README.md) first. It is the map; the code is the authority.

## Canonical docs

| Topic | Doc |
|---|---|
| Architecture and placement | [docs/architecture.md](docs/architecture.md) |
| Script format and validation | [docs/script-format.md](docs/script-format.md) |
| Reddit ingestion | [docs/reddit.md](docs/reddit.md), [reddit-fetcher/README.md](reddit-fetcher/README.md) |
| TTS pipeline and state | [docs/tts/README.md](docs/tts/README.md), [docs/tts/pipeline.md](docs/tts/pipeline.md) |
| TTS cast and derived voices | [docs/tts/cast.md](docs/tts/cast.md) |
| TTS quality gates | [docs/tts/quality-gates.md](docs/tts/quality-gates.md) |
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
- **Mark estimates.** Only measured TTS throughput counts; everything else is a
  planning estimate.
- **English only** for Late Line TTS. Do not add Chinese-market, Japanese, or
  Korean voices to an English cast.
- **TTS is locked to Libra-TTS + OpenVoice V2.** Do not add another TTS model,
  paid API, or reference-conditioned generator beyond the locked OpenVoice
  conversion. Hosts are Nina + Sam (call-in talk show) and Bob (news). Derived
  guest/caller voices use target references
  rendered from the eight Libra base voices only; no web/external reference clips
  in production. See [docs/tts/README.md](docs/tts/README.md) and
  [docs/tts/cast.md](docs/tts/cast.md).
- **Use the approved gates.** Structural-v1, the Libra terminal-frame gate,
  echo/comb pre-screen, and listening live under `tts/quality/`; keep them and
  follow [docs/tts/quality-gates.md](docs/tts/quality-gates.md). Listening remains
  the final gate. Do not recreate ad-hoc venvs or gate folders at the repo root.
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

TTS gates are separate from `npm run gate`; see
[docs/tts/quality-gates.md](docs/tts/quality-gates.md).

For docs-only changes, verify that every referenced path and symbol still exists.
Update the "Last verified" date when you re-check a doc against the code.
