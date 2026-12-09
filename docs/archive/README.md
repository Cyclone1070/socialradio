# Archive

Historical reasoning, not current behaviour. If a file here disagrees with
`docs/` or the code, it is wrong.

| File | What it records | Current doc |
|---|---|---|
| [hls-migration-plan-2026-09.md](hls-migration-plan-2026-09.md) | The HLS/lazy-playhead migration plan and its rejected alternatives | [../architecture.md](../architecture.md) |
| [plan-browserless-scrape-queue-2026-11.md](plan-browserless-scrape-queue-2026-11.md) | Completed browserless dev parity and durable scrape queue | [../reddit.md](../reddit.md) |
| [reddit-scraping-history-2026-11.md](reddit-scraping-history-2026-11.md) | Reddit extraction rounds, QA numbers, and lessons | [../reddit.md](../reddit.md) |
| [tts-research-2026-12.md](tts-research-2026-12.md) | The TTS market scan and the candidates that were rejected | [../tts/README.md](../tts/README.md) |

The old `docs/specs/*` plans and findings were removed from the working tree;
their useful conclusions are folded into the current docs above and the dated
histories in this directory. Git history still has the originals.

Archive rules:

- Add a dated file, do not rewrite history.
- Put a one-line status at the top: **historical, superseded by X**.
- Do not link to an archived file as if it were current. Link the current doc and
  mention the archive only for reasoning.
