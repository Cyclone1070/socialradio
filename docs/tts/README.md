# TTS: locked pipeline

Last verified: **2026-12-21**. Status: **locked 2026-12-15** (the current voice-service mapping is a placeholder, not the locked engine).

**MVP scope — 2026-12-20: the field reporter was removed from the MVP code in the script contract v2 rework.** It is a v2 idea only: no reporter field, speaker, voice map, pool or channel voice persistence exists.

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
| Field reporter — v2 only, removed from MVP code | not implemented | — |
| Break-liner announcement | Station; not a host role | Current placeholder only; not part of the locked host cast |

**Nina + Sam** host the call-in talk show; **Bob** reads the news. Hosts keep their base timbre so listeners can recognise them across episodes. Guests and callers use a rotating pool derived from Libra's eight base voices; see [cast.md](cast.md) for the base-8 rule, rotation, and mic FX. The app receives rotating caller voice ids from the speech contract. Reporter continuity is deferred to v2.

## Pipeline

```text
script line → Libra base render → terminal-frame repair
             → OpenVoice (derived voices only) → guest/caller FX
             → quality gates → listening → voice-service
```

- [pipeline.md](pipeline.md) — stages, scripts, measured costs, known limits.
- [cast.md](cast.md) — base voices, derived pool, rotation, mic FX.
- [quality-gates.md](quality-gates.md) — approved gates, commands, and coverage limits.
- [provider-boundary.md](provider-boundary.md) — proposed `SpeechRenderer` port, worker boundary, provider switching and build order (not implemented).

## Current state

- The decision is locked and the base-8 samples + gate package exist. **`voice-service` still runs `msedge-tts`** and is not wired to this pipeline. Its placeholder role mapping covers Nina/Sam/Bob/Caller/Station with a placeholder caller pool (`voice-service/src/voices.ts`); no Reporter mapping, pool or app-side reporter voice persistence exists. Every accepted turn carries `delivery` (style and optional pace), and the voice service passes a validated `LibraSpeechRequest` with a deterministic seed to its synthesizer.
- `tts/base-voices/`: eight Libra base samples, manifest, and a passing terminal-frame gate.
- `tts/pipeline/`: Libra base sampler and the tested OpenVoice V2 runner.
- `tts/quality/`: approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, and calibration evidence.
- The derived guest/caller manifest (reporter voices are v2) and a multi-voice batch runner are the next build; the current msedge caller pool is a placeholder, not the locked derived cast. See [cast.md](cast.md) and [pipeline.md](pipeline.md).
- `tts/auditions/vc-male-web/`: the approved 2026-12-15 reference-range audition. It used external targets, is historical evidence only, and is not production cast.

The earlier model-selection docs (candidate lists, old cast, prototype, costs, and style research) were removed when the pipeline was locked.
