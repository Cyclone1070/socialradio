# TTS: locked pipeline

Last verified: **2026-12-18**. Status: **locked 2026-12-15** (the current voice-service mapping is a placeholder, not the locked engine).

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
| Field reporter | rotating derived pool; one voice per channel, persisted by the app | Libra source performance → OpenVoice target |
| Break-liner announcement | Station; not a host role | Current placeholder only; not part of the locked host cast |

**Nina + Sam** host the call-in talk show; **Bob** reads the news. Hosts keep their base timbre so listeners can recognise them across episodes. Guests, callers and field reporters use a rotating pool derived from Libra's eight base voices; see [cast.md](cast.md) for the base-8 rule, rotation, and mic FX. The app persists the channel's reporter voice and receives rotating caller voice ids from the speech contract.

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

- The decision is locked and the base-8 samples + gate package exist. **`voice-service` still runs `msedge-tts`** and is not wired to this pipeline. Its placeholder role mapping covers Nina/Sam/Bob/Caller/Reporter/Station with placeholder caller/reporter pools (`voice-service/src/voices.ts`); the app-side cast passes and persists the reporter voice (`src/voice/audio.service.ts`, `src/channel/slot-filler.service.ts`).
- `tts/base-voices/`: eight Libra base samples, manifest, and a passing terminal-frame gate.
- `tts/pipeline/`: Libra base sampler and the tested OpenVoice V2 runner.
- `tts/quality/`: approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, and calibration evidence.
- The derived guest/caller/reporter manifest and a multi-voice batch runner are the next build; the current msedge caller/reporter pools are placeholders, not the locked derived cast. See [cast.md](cast.md) and [pipeline.md](pipeline.md).
- `tts/auditions/vc-male-web/`: the approved 2026-12-15 reference-range audition. It used external targets, is historical evidence only, and is not production cast.

The earlier model-selection docs (candidate lists, old cast, prototype, costs, and style research) were removed when the pipeline was locked.
