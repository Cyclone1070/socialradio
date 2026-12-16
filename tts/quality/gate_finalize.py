"""Freeze the structural gate from calibration controls and validate on held-out lines."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path("tts/quality/gate")
CAL = ROOT / "calib"

RULES = {
    "clip_fail": 0.001,
    "clip_warn": 0.0001,
    "quality_low": 2.4,
    "quality_fail_count": 2,
    "quality_warn_count": 1,
    "stoi_fail": 0.80,
    "stoi_warn": 0.85,
    "wer_delta_fail": 0.10,
    "wer_abs_fail": 0.15,
    "wer_delta_warn": 0.05,
    "wer_abs_warn": 0.10,
}

EXPECTED = {
    "clean": "acceptable",
    "noise30": "acceptable",
    "lowpass4k": "acceptable",
    "noise20": "mild",
    "noise10": "severe",
    "clip": "severe",
    "phase_rand": "severe",
    "dropout": "severe",
}


def gate(row: dict, baseline_wer: float) -> dict:
    s = row["structural"]
    m = row["mos"]
    quality = [m.get("utmos"), m.get("nisqa.mos"), m.get("dnsmos.ovrl")]
    qlow = sum(v is not None and v < RULES["quality_low"] for v in quality)
    wer_abs = row["wer"]
    wer_delta = row["wer"] - baseline_wer
    stoi = m.get("stoi")
    hard = []
    warn = []
    if s["clip_frac"] > RULES["clip_fail"]:
        hard.append(f"clipping fraction {s['clip_frac']:.4f}")
    elif s["clip_frac"] > RULES["clip_warn"]:
        warn.append(f"clipping fraction {s['clip_frac']:.4f}")
    if qlow >= RULES["quality_fail_count"]:
        hard.append(f"{qlow}/3 quality predictors < {RULES['quality_low']}")
    elif qlow >= RULES["quality_warn_count"]:
        warn.append(f"{qlow}/3 quality predictors < {RULES['quality_low']}")
    if stoi is not None and stoi < RULES["stoi_fail"]:
        hard.append(f"STOI {stoi:.3f}")
    elif stoi is not None and stoi < RULES["stoi_warn"]:
        warn.append(f"STOI {stoi:.3f}")
    if wer_delta > RULES["wer_delta_fail"] and wer_abs > RULES["wer_abs_fail"]:
        hard.append(f"WER {wer_abs:.1%}, +{wer_delta:.1%} over source")
    elif wer_delta > RULES["wer_delta_warn"] or wer_abs > RULES["wer_abs_warn"]:
        warn.append(f"WER {wer_abs:.1%}, +{wer_delta:.1%} over source")
    status = "fail" if hard else ("warn" if warn else "pass")
    return {"status": status, "hard": hard, "warn": warn, "quality_low_count": qlow, "wer_delta": round(wer_delta, 4), "wer_abs": wer_abs, "stoi": stoi}


def main() -> None:
    data = json.loads((CAL / "measurements.json").read_text())["rows"]
    clean_wer = {r["id"]: r["wer"] for r in data if r["variant"] == "clean"}
    for r in data:
        r["baseline_wer"] = clean_wer[r["id"]]
        r["gate"] = gate(r, r["baseline_wer"])
        r["expected"] = EXPECTED[r["variant"]]

    train = [r for r in data if r["split"] == "calibration"]
    test = [r for r in data if r["split"] == "validation"]

    def counts(rows, status):
        return sum(r["gate"]["status"] == status for r in rows)

    def summary(rows):
        out = {"n": len(rows), "pass": counts(rows, "pass"), "warn": counts(rows, "warn"), "fail": counts(rows, "fail")}
        out["clean_fail"] = sum(r["variant"] == "clean" and r["gate"]["status"] == "fail" for r in rows)
        out["severe_covered"] = sum(r["expected"] == "severe" and r["variant"] != "dropout" and r["gate"]["status"] == "fail" for r in rows)
        out["severe_covered_total"] = sum(r["expected"] == "severe" and r["variant"] != "dropout" for r in rows)
        out["severe_all"] = sum(r["expected"] == "severe" for r in rows)
        out["severe_all_fail"] = sum(r["expected"] == "severe" and r["gate"]["status"] == "fail" for r in rows)
        return out

    config = {
        "version": "structural-v1",
        "frozen_utc": datetime.now(timezone.utc).isoformat(),
        "rules": RULES,
        "calibration_ids": sorted({r["id"] for r in train}),
        "validation_ids": sorted({r["id"] for r in test}),
        "comparison_used": False,
        "coverage": "Clipping, ASR/STOI damage, and multi-predictor quality collapse. Isolated short dropouts and subtle artifacts are not detected; quality warnings are not perceptual verdicts.",
        "sources": {
            "vcc": "VCC2018 evaluation, CC BY 4.0, https://datashare.ed.ac.uk/handle/10283/3061",
            "tts": "Fresh Libra Bob lines not used in the comparison or stress set"
        }
    }
    canonical = json.dumps(config, sort_keys=True, ensure_ascii=False)
    config["sha256"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    (ROOT / "config.json").write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    (ROOT / "validation.json").write_text(json.dumps({
        "config": config,
        "train": summary(train),
        "validation": summary(test),
        "rows": [{k: r[k] for k in ("id", "split", "variant", "wer", "expected", "gate")} for r in data],
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"train": summary(train), "validation": summary(test)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
