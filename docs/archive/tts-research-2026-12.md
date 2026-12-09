# TTS market research (2026-12)

**Status: historical. Superseded by [../tts/README.md](../tts/README.md).**

This file records the shortlist that was considered before the current Late Line
auditions. It is not a recommendation.

## What the research covered

- **Qwen3-TTS 1.7B** — quality bar; voice design and instruction; eventually
  measured at 4.22x on a 4090.
- **IndexTTS-2.5** — zero-shot clone; 0.8B; non-commercial licence; eventually
  measured at 4.843x on a 4090.
- **VoxCPM2 / Nano-VLLM** — Apache-2.0; official 4090 RTF 0.30 standard, 0.13 Nano;
  Nano is CUDA-only.
- **ZONOS3-Mini** — recommended by the cost research because it was fast and cheap;
  **rejected on listening quality**. Its cost advantage is irrelevant if the voice
  is unusable.
- **Fish Audio Drama 3** — researched as a high-quality open dialogue model; not
  selected and not benchmarked on our harness.
- **MOSS-TTSD, Dia2, CSM** — dialogue-native research candidates; not selected.
- **Pocket TTS** — CPU-friendly clone; output was flat. The useful lesson was to cast
  from acted references, not neutral TTS demos.
- **MOSS-TTS-Nano, Kokoro, Ming, CosyVoice3, Audio8** — considered in the market
  scan; none is the current path.

## Why the old conclusions are stale

- The old shortlist optimized for a **USD 50/month** budget and a 4090 at USD 0.89/h.
  The current plan uses a Modal credit for demos, Community 4090 for non-critical
  batch, and Secure 4090 for paid work.
- The old research assumed **650 TTS hours/month**; the current cost basis is
  **719.1041 audio-hours/month** (653.731 talk hours plus 10% overhead).
- ZONOS was recommended without a listening test; the listening test rejected it.
- Fish was recommended from published benchmarks; it was never run on our harness.
- The old docs mixed production `voice-service` (Edge TTS) with the offline
  experiments. They are separate systems.

## Quality-screening lessons

- Cast from **acted references**, not neutral TTS demos. Pocket's flat output came
  from flat reference voices; the model reproduced the reference's energy.
- Judge **per turn**, before mixing. Aggregate pitch range across a scene is
  inflated by switching voices and can hide a flat performance.
- A pitch-range gate is triage, not an acting score. It removes obvious failures;
  it cannot judge charisma, timing, or conversational chemistry.
- ASR word error rate becomes less reliable on very expressive speech. Use it as a
  content check, not as an acting metric.
- Do not post-process a clone before A/B comparison. If the raw file sounds good,
  an EQ/compression chain can only hide what the model did.

## What survived

- The measured Qwen and Index throughput.
- The Vox standard/Nano RTF distinction.
- The English-only casting rule.
- The lesson that reference choice and per-line acting matter more than aggregate
  pitch metrics.
