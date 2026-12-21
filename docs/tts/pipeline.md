# TTS pipeline

Last verified: **2026-12-21**. Status: **locked and implemented**. The
provider/worker boundary is described in [provider-boundary.md](provider-boundary.md).

**MVP scope — 2026-12-20: the field reporter was removed from the MVP code in the script contract v2 rework.** The locked pipeline's MVP derived voices are guest/caller only.

```text
script line + role/delivery
  -> voice-service: cast, seed, SpeechRenderJob
  -> Libra-TTS base render                       (all voices)
  -> terminal-frame repair
  -> OpenVoice V2 conversion                     (derived voices only)
  -> guest/caller FX                             (stable per-ID chain)
  -> canonical 24 kHz mono WAV per turn
  -> voice-service: validate -> concat -> MP3 -> measure -> commit caller
```

## Stages

### 1. Libra base render

- Model: **Libra-TTS 0.1.1**, 8 fixed speaker IDs, 24 kHz mono, 0.3B.
- Hosts **Nina** (talk), **Sam** (co-host), and **Bob** (news) are rendered
  directly and are never converted.
- Guest/caller lines are performed by a host base so OpenVoice has a source
  performance; the target comes from the derived pool in [cast.md](cast.md).
- Controls: `style` one of `warm cheerful excited sad frightened calm serious wry
  tender whispering dramatic documentary`, plus `pace="slow" | "fast"`, plus
  `seed`.
- The online batch path is `tts/renderer/engine.py` (`RenderEngine` and its
  lazy `LibraBackend`). One accepted script is one `SpeechRenderJob` for the
  whole turn batch; it is not one HTTP call per line.
- `tts/pipeline/libra_base_voices.py` remains the offline script that
  regenerates the eight base samples.

### 2. Terminal-frame repair

Libra can emit one non-silent final 80 ms frame after a long silent tail. The
worker calls `repair_terminal_and_fade` from `tts/renderer/audio.py`, which
uses the approved `tts/quality/libra_post.py` helpers before output or
conversion. The terminal gate and its limits are in
[quality-gates.md](quality-gates.md).

### 3. OpenVoice V2 conversion

- Model: **OpenVoice V2** `ToneColorConverter`; **tau 0.3**; watermark disabled;
  output 22.05 kHz mono. `tts/renderer/engine.py` (`OpenVoiceBackend`)
  resamples to 24 kHz before the canonical WAV.
- Target references are acted Libra renders from the eight base voices, 10–20 s,
  clean, single-speaker. No external/web clips.
- The live worker loads a hash-verified reference from
  `tts/derived/references/<reference.id>.wav` and caches the target embedding
  for the process. References and provenance are in `tts/derived/manifest.json`.
- The earlier single-source development runner in `tts/pipeline/openvoice_runner.py`
  is not the online path.

### 4. Guest/caller FX

Built in `tts/renderer/audio.py` (`apply_fx`). The catalogue's `fxChain`
selects exactly one of `telephone-band` or `guest-room`; producers
`phone-a`/`phone-b` use the former and `room` the latter. FX runs only on
derived voices after OpenVoice and resampling, then normalization and the
canonical WAV write. Hosts are not processed. Unknown chains are rejected by
both the TypeScript catalogue schema and the Python job contract; the audio
function also refuses them.

### 5. Quality gates

Run `tts/quality/check_clip.py` on the source/target pair: default
`same-voice` mode for Libra/FX clips, `--mode openvoice` for converted clips
(STOI drops across voices, so it is informational there; clipping, WER, and
quality stay gated). Then run the Libra terminal gate and listen. See
[quality-gates.md](quality-gates.md). Target distinctness is not automated by
the structural gate; evaluate it by ear (and speaker cosine if needed).

Current evidence for the new reference clips: the approved terminal-frame check
passed all eight (`tts/derived/reference-terminal-gate.json`). The
structural-v1, echo/comb and human listening gates have not been completed for
the new derived pool. Those gates are pre-screens; listening remains the final
gate.

### 6. Voice-service wiring

Implemented. `voice-service/src/voice-catalog.ts` loads the immutable
`voice-service/catalog/voice-catalog.json`; `voices.ts` (`VoiceCaster`)
casts only through it; `speech-plan.ts` builds the job; `synthesizer.ts`
validates and assembles the result. `speech-renderer-config.ts` selects
`libra-openvoice-v2` by `VOICE_RENDERER` with no fallback.
`server.ts` creates one renderer and one caster at boot. The old
`msedge-tts` voice mapping and `LibraSpeechRequest` are gone;
`msedge-placeholder` exists only as an explicit dev/test adapter under
`voice-service/src/providers/`.

See [provider-boundary.md](provider-boundary.md) for the contract, HTTP
multipart format, retry rules, deployment and verification commands.

## Cost

Assumptions: 730 wall hours/month, 80% TTS (584 audio-hours/month), Modal on-demand L4 $0.7416/h; GPU hours = audio-hours × RTF.

| Model | GPU | RTF | GPU h/month | Serverless $/month | Min GPUs | Warm 24/7 $/month | Basis |
|---|---|---:|---:|---:|---:|---:|---|
| **Libra-TTS** | L4 | 0.162 | 95 | **$70** | 1 | **$541** | Measured warm, L4; 1.62 GiB peak; 24 kHz. |

**OpenVoice is not in the monthly figure yet.** The earlier approved measurement
was: 9.28 s source -> 2.7 s load, 20.8 s source-embedding extraction, 0.02 s
target extraction, 0.59 s conversion, 9.28 s output. Source embedding dominates,
so batch/segment reuse determines the real overhead. The first live
end-to-end smoke (four turns, including derived conversion) took 74.093 s wall
including cold start; it is not a throughput measurement.

## Known limits

- Libra terminal thump is intermittent. Re-run the terminal gate on every render.
- OpenVoice preserves the source's prosody and keeps some source timbre; a new target can trade distinctness for target likeness. Reference range carries over: wide references produce wider clones.
- Target identity and source bleed are not part of the structural gate.
- Caller rotation is an in-process cursor; a `voice-service` restart resets it. There is no persisted `last_used_episode`.
- The listening gate for the 24 new derived voices is pending. Until it is
  signed off, they are not approved for production rotation, regardless of the
  successful transport smoke.
- No streaming, per-turn HTTP job or provider failover. One active renderer is
  selected at boot, and one GPU container serves the job.

## Remaining

1. Listen to the new derived voices and complete the structural-v1 / echo-comb
   pre-screens.
2. Persist rotation across a voice-service restart if the rotating window must
   survive deploys (currently in-process only).
3. Measure warm OpenVoice batch cost and the actual monthly GPU bill.
