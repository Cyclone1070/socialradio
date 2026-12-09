# TTS model evidence

Measured on our 4090 harness unless marked **official** (published by the model
author) or **estimated**. The 4090 numbers are the only ones measured locally;
L4/A100/H100 figures elsewhere are planning estimates and must be re-benchmarked
before an invoice depends on them.

Last verified: **2026-12-09**.

## Throughput

| Model | Params | Mode | 4090 throughput | Notes |
|---|---:|---|---:|---|
| **CosyVoice2 optimized** | ~0.5B | Clone / instruct | **~7–10x estimated** | vLLM/TRT path; stock is ~3.3–4x |
| **VoxCPM2 Nano-VLLM** | ~2B | Clone / design | **7.69x official** (RTF 0.13) | CUDA-only; official RTF on 4090 |
| **IndexTTS-2.5** | ~0.8B | Zero-shot clone | **4.843x measured** (RTF 0.2065) | Autoregressive GPT dominates |
| **Qwen3-TTS 1.7B** | 1.92B | Design + instruct; Base clones | **4.22x measured** | Quality bar |
| **CosyVoice2 stock** | ~0.5B | Clone / instruct | **~3.6x estimated** | Original RTF 0.25–0.30 |
| **VoxCPM2 standard** | ~2B | Clone / design | **3.33x official** (RTF 0.30) | Official 4090 figure |

Model choice moves runtime by more than **2x** on the same GPU. Provider choice
moves it by a similar amount; do not benchmark one model and generalize.

## Model details

### Qwen3-TTS 1.7B

- Current quality bar.
- Supports voice design and natural-language instruction; the Base model clones.
- Current English voices: Aiden (American male), Jake (Australian male), Jennifer
  (American female, VoiceDesign).
- Measured 4.22x on the 4090. A100/H100 concurrency engines can serve many streams,
  but single-stream TTS does not scale linearly with the bigger card.
- Qwen's production license and voice usage terms must be checked against the
  model card before a commercial launch.

### IndexTTS-2.5

- Zero-shot clone only; no built-in roster. Every voice is a reference WAV.
- Current references: `tts-runs/refs/ming/alex.wav` (10.8s) and
  `tts-runs/refs/ming/jake.wav` (10.1s).
- Eight-turn pilot: `tts-runs/out/indextts-cpu/`; `scene.wav` is 74.16s.
- Natural-language instructions control emotion; pacing is `duration_factor` plus
  punctuation/sentence splitting, not a full prosody instruction channel.
- License: **CC-BY-NC / non-commercial** (bilibili). Do not put it in a paid
  production path without a separate license.

### VoxCPM2

- Apache-2.0; official 4090 RTF ~0.30, Nano-VLLM ~0.13.
- Nano-VLLM is CUDA-only; CPU-only execution is not supported. Standard Vox has a
  CPU path but is impractically slow for iteration (measured ~21.3 s/token in bf16
  on the local CPU).
- The 927 MB "TTF Vox" conversion found online is third-party, not OpenBMB. It was
  fast but produced noise/gibberish; do not present it as valid Vox output.
- No approved Late Line voice yet; treat it as a benchmark candidate.

### CosyVoice2

- Lighter 0.5B model; optimized vLLM/TRT path is very fast.
- Not selected for the current cast; useful as a throughput reference and a
  possible future lightweight path.
- Optimized numbers are estimates from the 4070/benchmark path, not measured on
  our 4090 harness.

## Voice auditions

| Voice | Model/path | Status |
|---|---|---|
| Aiden | Qwen built-in | Approved; English male |
| Jake | Qwen/Index | Approved; Australian male |
| Jennifer | Qwen VoiceDesign | Approved; English female |
| Alex | Index clone | Approved; male |
| Serena | Chinese-market voice | **Excluded from English preview** |

The current three-card preview is `tts-runs/out/voice-preview/index.html`. The
older eight-turn Index page is `tts-runs/out/model-audition/index.html`; it includes
Alex/Jake and the Serena station ID and is **not** the English-only preview.

## Rejected paths

- **ZONOS3-Mini** — rejected on listening quality. The old research doc's cost
  advantage does not matter if the voice is unusable.
- **Pocket TTS** — flat output; the useful lesson is to cast from acted references,
  not neutral TTS demos. See [the archived research](../archive/tts-research-2026-12.md).
- **MOSS-TTSD / Dia2 / CSM** — researched as dialogue-native options, not selected.
- **Fish Drama 3** — researched as a high-quality open option, not selected and not
  benchmarked on our harness.

## Measurement caveats

- The 4090 numbers are single-stream or moderate-batch, not a throughput-optimized
  server.
- A100/H100 batching can improve throughput 1.5–2x; a 4090's 24GB limits batch size.
- Published IndexTTS A100 TensorRT numbers (RTF 0.223 single, 0.123 at batch 8) are
  a different stack from our PyTorch 4090 run; do not compare them as apples to
  apples.
- Always record: model revision, dtype, GPU, batch size, reference length, text,
  and whether the number is RTF or throughput multiplier.
