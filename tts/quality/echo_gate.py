#!/usr/bin/env python3
"""Within-voice comb/echo gate for TTS clips.

This is deliberately not a voice-level classifier. It compares each clip only
against other clips from the same reference voice, so a voice that is generally
brighter or more reverberant does not automatically fail every line.

Signals:
  comb    short-delay cepstral prominence (0.3-6 ms): comb filtering / metallic ring
  hf      high-frequency peakiness (6-11 kHz): narrow resonant whistle
  clip    fraction of samples at full scale: hard-clip distortion
  stft    optional LAION STFT artifact score, read from a JSON sidecar

A clip needs at least two signals above its voice's median to be SUSPECT.
One signal is BORDERLINE. Zero is clean.
"""
from __future__ import annotations

import argparse
import json
import statistics
import wave
from pathlib import Path

import numpy as np
from scipy import signal


def load(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as w:
        sr = w.getframerate()
        x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768.0
        if w.getnchannels() > 1:
            x = x.reshape(-1, w.getnchannels()).mean(axis=1)
    return x, sr


def comb_prominence(x: np.ndarray, sr: int) -> float:
    n = 4096
    if len(x) < n:
        x = np.pad(x, (0, n - len(x)))
    vals = []
    for start in range(0, len(x) - n, n // 2):
        y = x[start:start + n] * np.hanning(n)
        cep = np.fft.irfft(np.log(np.abs(np.fft.rfft(y)) + 1e-12))
        lo, hi = int(0.0003 * sr), min(len(cep) - 1, int(0.006 * sr))
        seg = cep[lo:hi]
        base = signal.medfilt(seg, kernel_size=7)
        vals.append(float(np.max(seg - base)))
    return float(statistics.median(vals)) if vals else 0.0


def hf_peakiness(x: np.ndarray, sr: int) -> float:
    f, _, z = signal.stft(x, fs=sr, nperseg=1024, noverlap=768, window="hann", boundary=None)
    p = np.abs(z) ** 2
    band = p[(f >= 6000) & (f < sr / 2)]
    if band.size == 0:
        return 0.0
    return float(np.median(np.max(band, axis=0) / (np.median(band, axis=0) + 1e-12)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--comb-scores", default="")
    ap.add_argument("--json", default="")
    args = ap.parse_args()

    files = sorted(Path(args.input).glob("*.wav"))
    sidecar = json.loads(Path(args.comb_scores).read_text()) if args.comb_scores else {}
    rows = []
    for p in files:
        x, sr = load(p)
        voice = p.stem.split("-", 1)[0]
        row = {
            "id": p.stem,
            "voice": voice,
            "comb": round(comb_prominence(x, sr), 4),
            "hf": round(hf_peakiness(x, sr), 2),
            "clip": round(float(np.mean(np.abs(x) >= 0.999)), 6),
        }
        if p.stem in sidecar:
            row["stft"] = sidecar[p.stem]["stft_classifier"]["mean"]
        rows.append(row)

    def z(values: list[float]) -> list[float]:
        med = statistics.median(values)
        mad = statistics.median([abs(v - med) for v in values]) or 1e-9
        return [(v - med) / (1.4826 * mad) for v in values]

    for voice in sorted({r["voice"] for r in rows}):
        group = [r for r in rows if r["voice"] == voice]
        for key in ("comb", "hf", "clip", "stft"):
            vals = [r[key] for r in group if key in r]
            if len(vals) < 3:
                continue
            zs = z(vals)
            for r, zv in zip([r for r in group if key in r], zs):
                r["z_" + key] = zv

    for r in rows:
        hits = [k for k in ("comb", "hf", "clip", "stft") if r.get("z_" + k, -9) > 0.5]
        r["hits"] = hits
        r["verdict"] = "SUSPECT" if len(hits) >= 2 else ("BORDERLINE" if len(hits) == 1 else "clean")

    print(f"{'clip':22s} {'verdict':11s} {'comb':>7s} {'hf':>6s} {'clip':>9s} {'stft':>6s}  hits")
    for r in rows:
        print(
            f"{r['id']:22s} {r['verdict']:11s} {r['comb']:7.3f} {r['hf']:6.1f} "
            f"{r['clip']:9.5f} {r.get('stft', 0):6.3f}  {','.join(r['hits'])}"
        )
    if args.json:
        Path(args.json).write_text(json.dumps(rows, indent=2))


if __name__ == "__main__":
    main()
