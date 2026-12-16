# TTS assets

Late Line TTS is locked to **Libra-TTS + OpenVoice V2**. Decisions and operating docs live in [docs/tts](../docs/tts/README.md); this directory holds the base assets, runnable pipeline scripts, approved quality gates, and one historic audition page. It is not a model-research dump.

| Path | Contents |
|---|---|
| `base-voices/` | Eight fixed Libra base voices + `manifest.json` + passing `terminal-gate.json`. |
| `pipeline/` | `libra_base_voices.py` (regenerate base samples) and `openvoice_runner.py` (tested Modal converter). |
| `quality/` | Approved structural-v1 gate (`check_clip.py`, `gate/`, calibration scripts), Libra terminal-frame gate, echo/comb gate, LAION vendor models. |
| `auditions/vc-male-web/` | Approved 2026-12-15 external-reference audition. Historic evidence only; external targets are not production cast. |

Start with:

- [Locked decision and current state](../docs/tts/README.md)
- [Cast, derived pool, rotation, FX](../docs/tts/cast.md)
- [Pipeline, commands, costs](../docs/tts/pipeline.md)
- [Quality gates and limits](../docs/tts/quality-gates.md)

Do not add model-candidate pages, one-off experiment scripts, or ad-hoc gate folders here. Keep the approved gates in `quality/`; see [AGENTS.md](../AGENTS.md).
