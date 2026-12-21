# TTS pipeline

Last verified: **2026-12-21**. Status: **locked**. The proposed provider boundary and implementation order are in [provider-boundary.md](provider-boundary.md); no code has changed.

**MVP scope — 2026-12-20: the field reporter was removed from the MVP code in the script contract v2 rework.** The locked pipeline's MVP derived voices are guest/caller only.

```text
script line + role/style
  → Libra-TTS base render (Nina / Sam / Bob; guest source lines use a host base)
  → terminal-frame repair
  → OpenVoice V2 conversion              (derived guest/caller voices only)
  → guest/caller FX                     (stable per-ID chain; hosts clean)
  → quality gates → listening → voice-service
```

## Stages

### 1. Libra base render

- Model: **Libra-TTS 0.1.1**, 8 fixed speaker IDs, 24 kHz mono, 0.3B.
- Hosts **Nina** (talk), **Sam** (co-host), and **Bob** (news) are rendered directly and are never converted.
- Guest/caller lines are performed by a host base (usually Nina or Sam) so OpenVoice has a source performance; the target comes from the derived pool in [cast.md](cast.md).
- Controls: `style` one of `warm cheerful excited sad frightened calm serious wry tender whispering dramatic documentary`, plus `pace="slow" | "fast"`, plus `seed`.
- Scripts:

```bash
python tts/pipeline/libra_base_voices.py    # regenerate the 8 base samples; requires libra_tts
```
- There is no per-line batch Libra runner yet; that and the derived dispatch are the next build.

### 2. Terminal-frame repair

Libra can emit one non-silent final 80 ms frame after a long silent tail. Detect and zero it before conversion; use `tts/quality/libra_post.py` and the terminal gate in [quality-gates.md](quality-gates.md).

### 3. OpenVoice V2 conversion

- Model: **OpenVoice V2** `ToneColorConverter`; **tau 0.3**; watermark disabled; output 22.05 kHz mono.
- Target references must be acted Libra renders from the eight base voices, 10–20 s, clean, single-speaker. No external/web clips.
- Runner: `tts/pipeline/openvoice_runner.py` (Modal L4). It accepts a source WAV and one or more target references, and returns WAVs + timings.

```bash
OPENVOICE_SOURCE=tts/base-voices/bob.wav \
OPENVOICE_REFS=tts/base-voices/nina.wav \
OPENVOICE_OUT=/tmp/openvoice-out \
modal run tts/pipeline/openvoice_runner.py
```

`OPENVOICE_REFS` takes a comma-separated list or a directory. The runner is a tested single-source converter, not a batch scheduler; production guest dispatch will call it per segment. **This example converts Bob to Nina; a real derived voice uses a host source line and a base-8 target reference.**

### 4. Guest/caller FX

Not built. Apply the stable per-ID chain from [cast.md](cast.md) after conversion: telephone band for callers, room/EQ or light compression for guests. Do not process hosts. Keep profiles in the derived manifest; run `check_clip.py` in `same-voice` mode against the pre-FX convert, then listen.

### 5. Quality gates

Run `tts/quality/check_clip.py` on the source/target pair: default `same-voice` mode for Libra/FX clips, `--mode openvoice` for converted clips (STOI drops across voices, so it is informational there; clipping, WER, and quality stay gated). Then run the Libra terminal gate and listen. See [quality-gates.md](quality-gates.md). Target distinctness is not automated by the structural gate; evaluate it by ear (and speaker cosine if needed).

### 6. Wire to voice-service

Not built. `voice-service` still runs `msedge-tts`, and `src/voice` still points at it. Its placeholder role map in `voice-service/src/voices.ts` covers Nina/Sam/Bob/Caller/Station and returns caller identities; no reporter mapping or continuity exists. The speech request already carries each turn’s `delivery` and deterministic seed. Resolve the 24 kHz (Libra) → 22.05 kHz (OpenVoice) format handoff and add the pipeline call when wiring.

## Cost

Assumptions: 730 wall hours/month, 80% TTS (584 audio-hours/month), Modal on-demand L4 $0.7416/h; GPU hours = audio-hours × RTF.

| Model | GPU | RTF | GPU h/month | Serverless $/month | Min GPUs | Warm 24/7 $/month | Basis |
|---|---|---:|---:|---:|---:|---:|---|
| **Libra-TTS** | L4 | 0.162 | 95 | **$70** | 1 | **$541** | Measured warm, L4; 1.62 GiB peak; 24 kHz. |

**OpenVoice is not in the monthly figure yet.** Measured on L4 for the approved test: 9.28 s source → 2.7 s load, 20.8 s source-embedding extraction, 0.02 s target extraction, 0.59 s conversion, 9.28 s output. Source embedding dominates, so batch/segment reuse determines the real overhead; measure it before committing the monthly cost.

## Known limits

- Libra terminal thump is intermittent. Re-run the terminal gate on every render.
- OpenVoice preserves the source's prosody and keeps some source timbre; a new target can trade distinctness for target likeness. Reference range carries over: wide references produce wider clones.
- Target identity and source bleed are not part of the structural gate.
- No multi-voice batch runner, derived manifest, FX chain, or voice-service wiring yet.

## Next build

1. Derived voice manifest + acted base-8 reference clips (`cast.md`).
2. Batch Libra render → OpenVoice dispatch → guest FX → gates, with per-voice rotation tracking.
3. OpenVoice cost measurement and format handoff; wire into `voice-service`.
