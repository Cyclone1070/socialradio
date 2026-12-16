# TTS: locked pipeline

Last verified: **2026-12-15**. Status: **locked 2026-12-15**.

Late Line TTS is two models:

- **Libra-TTS** generates the base performance from its eight fixed speaker IDs.
- **OpenVoice V2** converts a base performance to a target timbre for derived guest/caller voices.

No other TTS model or paid API is in scope. External/web reference voices are not used in production.

## Cast

| Role | Voice | Path |
|---|---|---|
| Call-in talk host | **Nina** (Libra) | Libra direct |
| Call-in co-host | **Sam** (Libra) | Libra direct |
| News | **Bob** (Libra) | Libra direct |
| Guest / caller | rotating derived pool | Libra source performance → OpenVoice target |

**Nina + Sam** host the call-in talk show; **Bob** reads the news. Hosts keep their base timbre so listeners can recognise them across episodes. Guests and callers use a rotating pool derived from Libra's eight base voices; see [cast.md](cast.md) for the base-8 rule, rotation, and mic FX.

## Pipeline

```text
script line → Libra base render → terminal-frame repair
             → OpenVoice (derived voices only) → guest/caller FX
             → quality gates → listening → voice-service
```

- [pipeline.md](pipeline.md) — stages, scripts, measured costs, known limits.
- [cast.md](cast.md) — base voices, derived pool, rotation, mic FX.
- [quality-gates.md](quality-gates.md) — approved gates, commands, and coverage limits.

## Current state

- The decision is locked and the base-8 samples + gate package exist. **`voice-service` still runs `msedge-tts`** and is not wired to this pipeline.
- `tts/base-voices/`: eight Libra base samples, manifest, and a passing terminal-frame gate.
- `tts/pipeline/`: Libra base sampler and the tested OpenVoice V2 runner.
- `tts/quality/`: approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, and calibration evidence.
- The derived guest pool and a multi-voice batch runner are the next build. See [cast.md](cast.md) and [pipeline.md](pipeline.md).
- `tts/auditions/vc-male-web/`: the approved 2026-12-15 reference-range audition. It used external targets, is historical evidence only, and is not production cast.

The earlier model-selection docs (candidate lists, old cast, prototype, costs, and style research) were removed when the pipeline was locked.
