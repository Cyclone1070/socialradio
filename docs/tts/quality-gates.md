# TTS quality gates

Last verified: **2026-12-18**. Status: **approved; current**.

Gates are pre-screens. **Listening is the final gate.** All gate code, calibration data, and evidence live under `tts/quality/`; install dependencies from `tts/quality/requirements.txt` in a disposable environment outside the repo. Keep gates frozen; do not tune thresholds on clips you are judging.

## 1. Structural gate — `structural-v1`

Approved; frozen 2026-12-14. Detects clipping, catastrophic ASR/STOI damage, and consensus quality collapse.

- Rules: `tts/quality/gate/config.json` (SHA-256 pinned; do not edit without re-freezing).
- Checks: clipping fraction; WER vs expected and vs source; STOI vs source; UTMOS/NISQA/DNSMOS collapse.
- Verdicts: hard failure ⇒ `fail`; warning ⇒ `warn`; otherwise `pass`.
- Evidence: calibration 16 clips (8 pass / 2 warn / 6 fail; 0 clean fail); held-out validation 16 clips (7 pass / 2 warn / 7 fail; 0 clean fail). All 6 tested severe variants (noise10, clipping, phase randomisation) failed in both splits. Calibration includes fresh Libra lines and VCC2018 (CC BY 4.0).
- Known miss: the dropout variants pass; isolated short dropouts and subtle artifacts are not detected. Quality warnings are not perceptual verdicts.

Run on a source/target pair:

```bash
python tts/quality/check_clip.py \
  --source tts/quality/gate/comparison/bob-source.wav \
  --target tts/quality/gate/comparison/praat-24k.wav \
  --text "The city doesn’t really go quiet at night. It just changes hands. The people who keep it running come out, and the people who own it go to bed."
```

It prints JSON and exits non-zero on `fail`. `--source` is the pre-conversion/pre-FX version of the same line; omit it only when no source exists (then STOI and WER delta are unavailable). `--json PATH` saves the result.

**Cross-voice mode.** STOI compares waveforms and falls when the timbre changes, even when the words and quality survive: the Bob → Nina OpenVoice smoke conversion had WER 0% and normal quality predictors, but STOI 0.718 (a hard fail under the same-voice rules). Use `--mode openvoice` for OpenVoice conversions; it keeps clipping, WER, and quality predictors gated, reports STOI as informational, and exits non-zero only on those gates. Use the default `same-voice` mode for Libra direct, FX, and codec checks.

Provenance scripts:

- `tts/quality/gate_calibrate.py` — rebuild the synthetic degradation set and measure it.
- `tts/quality/gate_finalize.py` — freeze the rules and held-out validation.
- `tts/quality/gate_apply.py` — re-run the frozen comparison.
- `tts/quality/gate_report.py` — write `tts/quality/gate/report.html`.
- Data/evidence: `tts/quality/gate/` (`config.json`, `validation.json`, `comparison.json`, `calib/`, `comparison/`).

## 2. Libra terminal-frame gate

Libra occasionally emits one non-silent final 80 ms frame after 0.41–0.55 s of silence; it sounds like a thump/click. On 49 direct probes, 5 had the artifact; artifact final-frame RMS was 0.048–0.076 vs ≤0.0006 for clean clips. It is frame-level, so the repair is to **zero that final frame**, not fade or pad.

- Check current base clips: `python tts/quality/libra_terminal_gate.py` (reads `tts/base-voices/`, writes `terminal-gate.json`).
- Repair: `tts/quality/libra_post.py` — `terminal_burst_span()` and `remove_terminal_burst()`.
- Scope: observed on Libra-TTS 0.1.1 ONNX/24 kHz across bob/jon/nina; intermittent, not a general classifier. A clean frame is not proof of clean speech; a final frame could theoretically be legitimate. The permanent fix belongs in Libra's EOS path.
- All eight base samples pass.

## 3. Echo / comb gate

`tts/quality/echo_gate.py` compares each clip only with others from the same voice. Signals: comb prominence, high-frequency peakiness, clipping, optional LAION STFT artifact score. A clip needs two signals above its voice's median to be `SUSPECT`; one is `BORDERLINE`. Use it as a batch pre-screen for metallic/echo artifacts before listening; it is not a voice-level or perceptual classifier.

```bash
python tts/quality/echo_gate.py --input DIR --json echo.json
```

Optional LAION detectors are vendored in `tts/quality/vendor/laion/` (Apache-2.0).

## 4. Listening gate

Final gate. Automated scores cannot establish that a voice sounds natural, distinct, or right for a role. History: an earlier Bob-family variant passed the structural gate but failed listening, so both layers stay. Listen to every new derived voice at least once before it enters rotation, and re-check a rotating sample each batch.

Reserved test line for comparisons:

> The city doesn’t really go quiet at night. It just changes hands. The people who keep it running come out, and the people who own it go to bed.
