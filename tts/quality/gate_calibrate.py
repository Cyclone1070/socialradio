"""Calibrate a structural TTS gate on public and held-out clean speech.

Ground truth is the known degradation applied, not the comparison clips.
The comparison set is never read by prepare/calibrate/validate.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel
from jiwer import wer
from scipy.signal import butter, resample_poly, sosfilt
import speechonnxmetrics as sm

ROOT = Path("tts/quality/gate/calib")
SR = 24000
N_FFT = 1024
HOP = 256

SOURCES = [
    ("calib-vcc-m", "calibration", "The hills ran up clear above the vegetation in spires of naked rock."),
    ("calib-libra-a", "calibration", "The ferry was late, so we drank bad coffee and watched the rain move across the harbor."),
    ("calib-vcc-f", "validation", "The hills ran up clear above the vegetation in spires of naked rock."),
    ("calib-libra-b", "validation", "My neighbor keeps a battered green canoe on the roof of his car, even though he has never once put it in water."),
]

VARIANTS = ["clean", "noise30", "noise20", "noise10", "clip", "lowpass4k", "phase_rand", "dropout"]


def norm_text(s: str) -> str:
    s = s.lower().replace("’", "'").replace("‘", "'")
    s = re.sub(r"[^a-z0-9' ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def read24(path: Path) -> np.ndarray:
    x, fs = sf.read(path, dtype="float64")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if fs != SR:
        x = resample_poly(x, SR, fs).astype(np.float64)
    x = x - np.mean(x)
    peak = max(np.max(np.abs(x)), 1e-9)
    x = x / peak * 0.89
    fade = int(0.006 * SR)
    if len(x) > 2 * fade:
        x[:fade] *= np.linspace(0, 1, fade)
        x[-fade:] *= np.linspace(1, 0, fade)
    return x


def write(path: Path, y: np.ndarray) -> None:
    sf.write(path, np.asarray(y, dtype=np.float32), SR, subtype="PCM_16")


def add_noise(x: np.ndarray, snr_db: float, rng: np.random.Generator) -> np.ndarray:
    p = np.mean(x * x)
    npow = p / (10 ** (snr_db / 10))
    n = rng.normal(0, np.sqrt(max(npow, 1e-12)), len(x))
    return x + n


def lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    sos = butter(6, cutoff / (SR / 2), btype="lowpass", output="sos")
    return sosfilt(sos, x)


def phase_rand(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    win = np.hanning(N_FFT)
    pad = N_FFT
    xp = np.pad(x, (pad, pad + N_FFT), mode="reflect")
    n_frames = 1 + (len(xp) - N_FFT) // HOP
    out = np.zeros(len(xp))
    wsum = np.zeros(len(xp))
    for i in range(n_frames):
        s = i * HOP
        frame = xp[s:s + N_FFT] * win
        mag = np.abs(np.fft.rfft(frame))
        phase = rng.uniform(-np.pi, np.pi, len(mag))
        y = np.fft.irfft(mag * np.exp(1j * phase), n=N_FFT) * win
        out[s:s + N_FFT] += y
        wsum[s:s + N_FFT] += win * win
    return (out / np.maximum(wsum, 1e-8))[pad:pad + len(x)]


def prepare() -> None:
    (ROOT / "src").mkdir(parents=True, exist_ok=True)
    (ROOT / "set").mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(20261214)
    manifest = []
    for ident, split, text in SOURCES:
        src = ROOT / "src" / f"{ident}.wav"
        clean = read24(src)
        for kind in VARIANTS:
            y = clean.copy()
            if kind.startswith("noise"):
                y = add_noise(y, float(kind[5:]), rng)
            elif kind == "clip":
                y = np.clip(y * 5.0, -1.0, 1.0)
            elif kind == "lowpass4k":
                y = lowpass(y, 4000)
            elif kind == "phase_rand":
                y = phase_rand(y, rng)
            elif kind == "dropout":
                for frac in (0.28, 0.52, 0.76):
                    start = int(len(y) * frac)
                    y[start:start + int(0.03 * SR)] = 0.0
            if kind not in ("clip",):
                y = y - np.mean(y)
                y = y / max(np.max(np.abs(y)), 1e-9) * 0.89
            p = ROOT / "set" / f"{ident}__{kind}.wav"
            write(p, y)
            manifest.append({"id": ident, "split": split, "variant": kind, "text": text, "path": str(p)})
        print(ident, split, "prepared", flush=True)
    (ROOT / "manifest.json").write_text(json.dumps({"sr": SR, "items": manifest}, ensure_ascii=False, indent=2), encoding="utf-8")


def structural(path: Path) -> dict:
    x, fs = sf.read(path, dtype="float64")
    if x.ndim > 1:
        x = x.mean(axis=1)
    peak = float(np.max(np.abs(x))) if len(x) else 0.0
    clip = float(np.mean(np.abs(x) >= 0.999)) if len(x) else 0.0
    # longest exact-zero run, in seconds
    z = np.abs(x) < 1e-9
    longest = 0
    run = 0
    for v in z:
        run = run + 1 if v else 0
        longest = max(longest, run)
    return {
        "duration_s": round(len(x) / fs, 3),
        "peak": round(peak, 4),
        "clip_frac": round(clip, 6),
        "zero_run_s": round(longest / fs, 4),
        "rms_db": round(float(20 * np.log10(max(np.sqrt(np.mean(x * x)), 1e-12))), 2),
    }


def resample16(path: Path) -> np.ndarray:
    x, fs = sf.read(path, dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if fs != 16000:
        x = resample_poly(x, 16000, fs).astype(np.float32)
    return np.ascontiguousarray(x)


def measure() -> None:
    data = json.loads((ROOT / "manifest.json").read_text())
    by_source = {s[0]: s[2] for s in SOURCES}
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    rows = []
    for item in data["items"]:
        p = Path(item["path"])
        mos = sm.score(str(p), ["utmos", "dnsmos", "nisqa"])
        ref = ROOT / "set" / f"{item['id']}__clean.wav"
        mos.update(sm.score(str(p), ["stoi", "estoi"], ref=str(ref)))
        segs = list(model.transcribe(resample16(p), language="en", beam_size=5, vad_filter=False, condition_on_previous_text=False)[0])
        text = " ".join(s.text.strip() for s in segs).strip()
        w = float(wer(norm_text(by_source[item["id"]]), norm_text(text))) if text else 1.0
        row = dict(item)
        row["wer"] = round(w, 4)
        row["transcript"] = text
        row["mos"] = mos
        row["structural"] = structural(p)
        rows.append(row)
        print(item["id"], item["variant"], "WER", round(w, 3), "UTMOS", round(mos["utmos"], 2), "NISQA", round(mos["nisqa.mos"], 2), "DNS", round(mos["dnsmos.ovrl"], 2), "STOI", round(mos["stoi"], 3), "clip", row["structural"]["clip_frac"], flush=True)
    (ROOT / "measurements.json").write_text(json.dumps({"rows": rows}, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> None:
    prepare()
    measure()


if __name__ == "__main__":
    main()
