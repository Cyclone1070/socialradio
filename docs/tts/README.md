# TTS: locked pipeline

Last verified: **2026-12-21**. Status: **locked 2026-12-15; implemented and wired to the locked engine**. The new derived pool still needs human listening sign-off.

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
- [provider-boundary.md](provider-boundary.md) — implemented `SpeechRenderer` port, HTTP worker contract, configuration, deployment and verification.
- [audit-2026-12-21.md](audit-2026-12-21.md) — independent post-implementation audit, fixes and remaining risks.

## Current state

- `voice-service` loads the immutable catalogue and selects exactly one renderer with `VOICE_RENDERER`; the production choice is `libra-openvoice-v2`, a bearer-authenticated HTTP call to the Modal L4 worker. There is no fallback to `msedge`. The old `SPEAKER_VOICE_MAP`, `CALLER_VOICE_POOL` and `LibraSpeechRequest` are gone. Every accepted turn carries `delivery` (style and optional pace), and the voice service builds one deterministic `SpeechRenderJob` with `seedForTurn`, then validates, concatenates and measures returned clips.
- `voice-service/catalog/voice-catalog.json` has fixed host voices plus the 24-id derived caller pool. `tts/derived/manifest.json` pins provenance and hashes; the eight acted base-8 target references are in `tts/derived/references/` (10.00–16.64 s; terminal-frame gate pass). The structural/echo-comb gates and human listening are still pending for this new pool.
- `tts/base-voices/`: eight Libra base samples, manifest and a passing terminal-frame gate.
- `tts/pipeline/`: Libra base sampler and the earlier single-source OpenVoice runner. The online path is `tts/renderer/` (contract, audio processing, engine, FastAPI endpoint and Modal deployment).
- `tts/quality/`: approved structural-v1 gate, Libra terminal-frame gate, echo/comb gate, and calibration evidence.
- The dev/test `msedge-placeholder` adapter lives only under `voice-service/src/providers/` and is selected explicitly; it is not the locked cast. See [cast.md](cast.md) and [pipeline.md](pipeline.md).
- `tts/auditions/vc-male-web/`: the approved 2026-12-15 reference-range audition. It used external targets, is historical evidence only, and is not production cast.

The earlier model-selection docs (candidate lists, old cast, prototype, costs, and style research) were removed when the pipeline was locked.
