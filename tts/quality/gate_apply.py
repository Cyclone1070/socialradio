"""Apply the frozen structural gate to the single-line comparison. No threshold edits."""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

import numpy as np
import soundfile as sf
import speechonnxmetrics as sm
from faster_whisper import WhisperModel
from jiwer import wer
from scipy.signal import resample_poly

ROOT = Path("tts/quality/gate")
COMPARE = Path("tts/quality/gate/comparison")
SRC = COMPARE / "bob-source.wav"
EXPECTED = "The city doesn’t really go quiet at night. It just changes hands. The people who keep it running come out, and the people who own it go to bed."
FILES = [("praat-24k", COMPARE / "praat-24k.wav"), ("phase-112", COMPARE / "phase-112.wav")]


def norm(s: str) -> str:
    s = s.lower().replace("’", "'").replace("‘", "'")
    s = re.sub(r"[^a-z0-9' ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def load16(path: Path) -> np.ndarray:
    x, fs = sf.read(path, dtype="float32")
    if x.ndim > 1:
        x = x.mean(axis=1)
    if fs != 16000:
        x = resample_poly(x, 16000, fs).astype(np.float32)
    return np.ascontiguousarray(x)


def structural(path: Path) -> dict:
    x, fs = sf.read(path, dtype="float64")
    if x.ndim > 1:
        x = x.mean(axis=1)
    return {
        "duration_s": round(len(x) / fs, 3),
        "peak": round(float(np.max(np.abs(x))), 4),
        "clip_frac": round(float(np.mean(np.abs(x) >= 0.999)), 6),
        "rms_db": round(float(20 * np.log10(max(np.sqrt(np.mean(x * x)), 1e-12))), 2),
    }


def transcribe(model, path: Path) -> str:
    segs = list(model.transcribe(load16(path), language="en", beam_size=5, vad_filter=False, condition_on_previous_text=False)[0])
    return " ".join(s.text.strip() for s in segs).strip()


def gate(row: dict, rules: dict, baseline_wer: float) -> dict:
    s, m = row["structural"], row["mos"]
    quality = [m.get("utmos"), m.get("nisqa.mos"), m.get("dnsmos.ovrl")]
    qlow = sum(v is not None and v < rules["quality_low"] for v in quality)
    wd = row["wer"] - baseline_wer
    stoi = m.get("stoi")
    hard, warn = [], []
    if s["clip_frac"] > rules["clip_fail"]:
        hard.append(f"clipping fraction {s['clip_frac']:.4f}")
    elif s["clip_frac"] > rules["clip_warn"]:
        warn.append(f"clipping fraction {s['clip_frac']:.4f}")
    if qlow >= rules["quality_fail_count"]:
        hard.append(f"{qlow}/3 quality predictors < {rules['quality_low']}")
    elif qlow >= rules["quality_warn_count"]:
        warn.append(f"{qlow}/3 quality predictors < {rules['quality_low']}")
    if stoi is not None and stoi < rules["stoi_fail"]:
        hard.append(f"STOI {stoi:.3f}")
    elif stoi is not None and stoi < rules["stoi_warn"]:
        warn.append(f"STOI {stoi:.3f}")
    if wd > rules["wer_delta_fail"] and row["wer"] > rules["wer_abs_fail"]:
        hard.append(f"WER {row['wer']:.1%}, +{wd:.1%} over source")
    elif wd > rules["wer_delta_warn"] or row["wer"] > rules["wer_abs_warn"]:
        warn.append(f"WER {row['wer']:.1%}, +{wd:.1%} over source")
    return {"status": "fail" if hard else ("warn" if warn else "pass"), "hard": hard, "warn": warn, "quality_low_count": qlow, "wer_delta": round(wd, 4), "stoi": stoi}


def main() -> None:
    cfg_path = ROOT / "config.json"
    before = hashlib.sha256(cfg_path.read_bytes()).hexdigest()
    cfg = json.loads(cfg_path.read_text())
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    source_text = transcribe(model, SRC)
    baseline = float(wer(norm(EXPECTED), norm(source_text))) if source_text else 1.0
    rows = []
    for ident, path in FILES:
        m = sm.score(str(path), ["utmos", "dnsmos", "nisqa"])
        m.update(sm.score(str(path), ["stoi", "estoi"], ref=str(SRC)))
        text = transcribe(model, path)
        row = {"id": ident, "file": path.name, "wer": round(float(wer(norm(EXPECTED), norm(text))) if text else 1.0, 4), "transcript": text, "mos": m, "structural": structural(path)}
        row["baseline_wer"] = baseline
        row["gate"] = gate(row, cfg["rules"], baseline)
        rows.append(row)
        print(ident, row["gate"]["status"], row["gate"], flush=True)
    after = hashlib.sha256(cfg_path.read_bytes()).hexdigest()
    out = {
        "config_sha256": cfg["sha256"],
        "config_file_sha256_before": before,
        "config_file_sha256_after": after,
        "unchanged": before == after,
        "source_transcript": source_text,
        "baseline_wer": baseline,
        "rows": rows,
    }
    (ROOT / "comparison.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"unchanged": out["unchanged"], "baseline_wer": baseline, "rows": [{k: r[k] for k in ("id", "gate")} for r in rows]}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
