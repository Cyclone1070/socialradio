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

Modal's public L4 price on 2026-12-21 is **$0.000206/s ($0.7416/h)**. Load
time, input execution and the post-input `scaledown_window` are billed; CPU
and memory are additional. The numbers below are GPU-only and come from one
four-turn mixed job (three direct host turns and one derived caller, about
12.5-12.9 s of audio) on the deployed L4. They are a measurement, not a
production bill.

| state | engine time | Modal request duration | basis |
|---|---:|---:|---|
| warm, same container | 2.14 s | 2.26 s | 0.166 RTF on 12.875 s audio |
| cold after idle, compile cache present | 48.3 s | 56.0 s | 15.3 s Libra load and 21.9 s first Libra use include startup; OpenVoice load 4.8 s + first source embedding 21.3 s |
| pre-audit cold, for comparison | 60.2 s execution | 64.5 s | first live version, before the audit |

At this price an isolated job pays request time plus the idle window. Before
the audit that was roughly `(64.5 + 60) × $0.000206 = $0.0256` GPU-only; the
audited worker is `(56.0 + 15) × $0.000206 = $0.0146`, about **43% lower**.
The warm GPU cost is about `$0.00047` per job.

Extrapolating the single warm RTF of 0.166 over 584 audio-hours gives about
95 GPU-hours or **$72/month** in warm compute. Treat that as an estimate only:
a complete plan needs the derived-audio share, the production inter-arrival
distribution and the actual cold-start rate. Generated call-in audio is
usually sparse, so cold startups and idle windows dominate the isolated-job
case. Stage timings show that the old 20.8 s OpenVoice observation was a
first-use cost, not a per-turn source-embedding cost: warm conversion is
~0.2 s while a cold first use spends ~26 s. Do not build a caching layer for
unique source audio on the strength of that old number.

Two optimization experiments were measured and rejected: disabling
`LIBRA_COMPILE` shortened the cold total from 48.3 s to 40.0 s but made warm
Libra time 2.5 s instead of 1.9 s (warm RTF 0.166 -> 0.21); an in-memory
OpenVoice path removed disk round-trips but the first source embedding stayed
at ~20 s, so the approved upstream converter path was restored. The remaining
cold cost is dominated by first-use model/kernel initialization. A GPU memory
snapshot is the next candidate to benchmark, not an implemented claim.

The app gives each synthesis one absolute deadline (120 s base + 0.75 s per
audio second). Long scripts are split at turn boundaries into deterministic
jobs sharing that deadline; the worker checks it before each turn and returns
504 `render_deadline_exceeded` before the transport guard fires. The worker's
own 900 s cap remains, so one exceptionally long single turn can still
overrun. All production requests carry a deadline.

## Turn-batching measurement (2026-12-22)

On the deployed L4, 32 turns (127.36 s of audio) through the pinned Libra 0.1.1
model gave: per-turn baseline 18.36 s (RTF 0.144); 8-prompt batches 7.71 s
(2.38x), 16 batches 7.75 s, 32/64 batches 7.34-7.35 s (2.50x). Peak VRAM rose
from 1.45 GiB to 2.77 GiB. The exact warm measurements and comparison are in
`tts/renderer/benchmarks/2026-12-22-l4-batching.json`.

At the time of this measurement batching was not enabled in production (the later decision is recorded below). The generated samples are not
bit-identical: only 3 of 32 turns had the same sample count, and equal-length
turns diverged (minimum correlation 0.02). That can be harmless stochastic
drift, but the approved quality gates have not cleared it; enabling it would
change the audio without listening sign-off. The measurement validates the
speed potential, not the release decision.

A separate 8-turn control with batch size 1 reproduced the per-turn baseline
exactly on all 8 turns (4.572 s vs 4.563 s), while batch size 8 was 2.03x faster
and had no same-length turns. So the divergence begins with real batching, not
with our reconstructed prompt path: different batch shapes change bf16
reduction/kernel paths, and small logit differences can tip an autoregressive
sample. This is not evidence that quality is worse; WER/listening are not
measured. See `tts/renderer/benchmarks/2026-12-22-l4-batching-control.json`.

### Larger-batch sweep and quality check

The 64-turn run (254.8 s audio) improved from a 36.36 s per-turn baseline to
13.34 s at a true 64-prompt batch (2.73x, 4.10 GiB peak VRAM). At 128 turns
(509.6 s), 64 prompts took 26.75 s and 128 prompts 25.89 s (2.83x, 6.73 GiB).
At 256 turns (1,020.6 s), 128 prompts took 52.70 s (2.78x, 4.97 GiB) while 256
prompts took 55.92 s (2.62x, 12.31 GiB): throughput turns down before memory
does. A 384-prompt batch succeeded (84.93 s, 17.79 GiB); 512 prompts hit CUDA
OOM (21.34 GiB of the 22.08 GiB L4). The best measured throughput is around
128 prompts, not the largest feasible batch. Full records:
`tts/renderer/benchmarks/2026-12-22-l4-batching-sweep.json`.

The approved structural-v1 gate was then run on eight sampled baseline/batch-256
pairs. WER was 0% for both paths and clipping was clean. Without the invalid
cross-take STOI comparison (different stochastic takes are not a pre-FX source),
the absolute quality-predictor gate was not clean for either: baseline had
2 pass / 5 warn / 1 fail, batch-256 had 2 pass / 3 warn / 3 fail. Mean UTMOS was
4.150 vs 4.100, DNSMOS-overall 2.788 vs 2.634, and NISQA-MOS 2.134 vs 2.497 —
mixed, not a clean win. This is not enough evidence to say batching is safe,
so it was disabled at that point pending the listening gate and further quality work.

A targeted follow-up on prompt 7 found a real audible regression at batch 128:
its batch clip begins “That... that is...” (the normal clip begins “That is...”).
The full batch was rerendered and is byte-identical to the original pair. The
same prompt at batch 1/8/16/32/64 keeps the correct transcript (audio still
differs from per-turn for every batch size above 1). This is a reproducible
quality regression at 128, not an argument/seed mismatch or a flaky sample.
The 128 setting is therefore not safe to enable as-is. See
`tts/renderer/benchmarks/2026-12-22-l4-batching-stutter.json`.

### All-prompt quality audit, official support and cost (2026-12-22)

Libra's README documents batched synthesis as "Long text is split at sentence
ends and read up to 64 utterances at a time" and its default is
`batch_size=64`. So batching is an official feature, but our 128/256/384
settings are beyond the documented 64-prompt range. A public issue search
for "batch" returned no reports; that is not a guarantee.

We rendered all 128 prompts at per-turn, batch 64 and batch 128 (509.6 s audio)
and transcribed all 384 clips with Whisper small.en:

| Path | mean WER | clips with WER>0 | new clips vs baseline |
|---|---:|---:|---:|
| per-turn | 0.88% | 9 | — |
| batch 64 | 0.80% | 9 | 1 (index 109, Caller -> Collar) |
| batch 128 | 0.77% | 10 | 2 (index 7 repeated "That"; index 23 on -> in) |

There is no broad accuracy collapse: the mean WER is effectively flat (the
baseline itself includes ASR number/spelling mismatches). But 1/128 at 64 and
2/128 at 128 are changed-word regressions, so even the official 64 setting is
not lossless. The existing structural gate would only warn on prompt 7's
0.091 WER (its fail threshold needs WER>0.15), so a dedicated text guardrail
must use a stricter calibrated check. It would also not cover prosody, timbre
or naturalness.

Modal lists the L4 at $0.000206/s. Using the 128-turn timing: GPU time costs
$0.106 per audio-hour per-turn, $0.0388 at batch 64 and $0.0376 at batch 128
(before CPU/memory and guardrail cost). Batch 64 takes 63% off GPU time; the
step to 128 adds only ~3% and adds the observed regressions. If batch 64 is
adopted, it should sit behind a per-clip transcript verifier with a
per-turn fallback, then shadow-tested and listened to. Batch 128 should not
be the production setting. The 128-turn audit record is
`tts/renderer/benchmarks/2026-12-22-l4-batching-quality-all128.json`.


### Instrumented telemetry (2026-12-22)

On 128 turns (509.6 s of audio): baseline 72.97 s; batch 32 28.99 s, batch 64
26.64 s, batch 128 25.85 s. The batch stage split is preparation 0.04 s,
generation 23.01/20.83/20.05 s, and decode 5.94/5.77/5.76 s. Decode is outside
the batch and leaves a roughly 5.8 s floor; preparation is negligible.

At 5 Hz, nvidia-smi reported: GPU active-time utilization 92.7% for baseline
and 93.3-93.4% for every batch (not a discriminator); memory-bandwidth
utilization 53.6% -> 90.6/91.5/90.9%; mean power 66.0 W -> 71.1/71.8/71.2 W
against a 72 W limit; mean SM clock ~1,997 -> 1,909/1,862/1,842 MHz; temperature
~76-77 C; GPU memory used 1.99 -> 3.49/6.47/10.72 GB. Torch peak allocated was
1.45 -> 2.31/4.08/6.74 GiB (peak reserved 1.63 -> 3.09/5.97/10.12 GiB). Process
CPU time was ~0.99 core-equivalents in every configuration (includes the
sampler; approximate).

By batch 32 the memory subsystem is already near saturation and the GPU is
running at its power limit. Doubling 64 -> 128 buys only ~3%. Combined with the
~5.8 s non-batched decoder, this is consistent with a memory-bandwidth/power
ceiling rather than one clean FLOPS number; SM occupancy and throttle-reason
counters were not collected. Record:
`tts/renderer/benchmarks/2026-12-22-l4-batching-telemetry.json`.


### Production decision and implementation (2026-12-22)

The decision is **batch 64**, not 128. The worker's `LibraBackend.synthesize_many`
groups up to 64 utterance prompts across the turns in one job, using the same
voice/style/pace/seed prompt construction and decode/gap semantics as the
single-turn path. Jobs with more prompts use multiple groups; the model is
constructed with batch_size=64. The library documents this range (up to 64
utterances); 128 stays disabled.

After a batch, `RenderEngine` runs `WhisperTranscriptGuard` (faster-whisper
small.en on the L4): the clip's transcript must be within 0.05 normalized WER
of the script after removing stage tags. A rejected clip is re-rendered alone
through the ordinary per-turn path, then accepted. `render_timing` reports
batchUsed, guardChecks, guardRetries, guardMs and guardFallbackMs. The guard
is deliberately stricter than structural-v1 so it catches the 0.091-WER
prompt-7 repeat; ordinary ASR number/spelling noise may also cause a harmless
single-turn retry.

Live check after deploy: a 4-turn job ran with batchUsed=true, guardChecks=4,
guardRetries=0. Warm back-to-back calls took 1.7-1.8 s total for 12.7 s of
audio, of which the guard was ~0.32 s per call (first call also paid the
Whisper model load). The listening gate is still unverified; the product owner
accepted the residual risk for batch 64 with this guard.

## Known limits

- Libra terminal thump is intermittent. The online worker always applies the
  approved repair, but the terminal gate is an offline check: re-run it after a
  model, reference or delivery change. It is not an automated per-render gate.
- OpenVoice preserves the source's prosody and keeps some source timbre; a new target can trade distinctness for target likeness. Reference range carries over: wide references produce wider clones.
- Target identity and source bleed are not part of the structural gate.
- Caller rotation is durable per channel in Postgres (last voice id + catalogue
  version) and cast evidence per talk segment. Rotation and segments commit in
  one transaction; there is no separate `last_used_episode` history.
- The listening gate for the 24 new derived voices is pending. Until it is
  signed off, they are not approved for production rotation, regardless of the
  successful transport smoke.
- No streaming, per-turn HTTP job or provider failover. One active renderer is
  selected at boot, and one GPU container serves the job. `LibraBackend` now
  batches up to 64 utterance prompts across turns (then decodes each clip
  individually); 64 is the documented Libra ceiling and the production choice.
- A cold container still pays tens of seconds of model load/first-use work.
  Persistent compile caches and a 15 s idle window cut the measured isolated
  job by about 43%, but do not remove that startup. A GPU memory snapshot is
  an untested next experiment.
- `voice-service` requires `VOICE_SERVICE_TOKEN` on `/synthesize`. Its port is
  also bound to host loopback in compose; the token is the authentication
  boundary, not the network location.

## Remaining

1. Listen to the new derived voices and complete the structural-v1 / echo-comb
   pre-screens.
2. Benchmark GPU memory snapshots and T4 vs L4 after production inter-arrival
   data; run the quality gates on turn batching before deciding whether to
   enable it (speed measured at 2.83x on 128 prompts; quality not cleared).
