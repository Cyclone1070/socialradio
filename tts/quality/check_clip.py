#!/usr/bin/env python3
"""Apply the frozen structural gate to one source/target clip pair.

This is the usable entry point for the approved structural-v1 gate. The
calibration and comparison scripts remain in this directory for provenance.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from gate_apply import gate, load16, norm, structural, transcribe


def load_rules() -> dict:
    cfg = json.loads((Path(__file__).resolve().parent / "gate" / "config.json").read_text(encoding="utf-8"))
    return cfg["rules"]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source", type=Path, help="pre-conversion or pre-FX WAV for the same line (needed for STOI and WER delta)")
    ap.add_argument("--target", type=Path, required=True, help="clip to gate")
    ap.add_argument("--text", required=True, help="expected transcript")
    ap.add_argument("--baseline-wer", type=float, help="source WER; computed from --source when omitted")
    ap.add_argument("--mode", choices=["same-voice", "openvoice"], default="same-voice", help="same-voice processing gates STOI; OpenVoice conversions report STOI but gate clipping, WER, and quality only")
    ap.add_argument("--json", type=Path, help="write the full result JSON here")
    args = ap.parse_args()

    from faster_whisper import WhisperModel
    import speechonnxmetrics as sm
    from jiwer import wer

    rules = load_rules()
    model = WhisperModel("small.en", device="cpu", compute_type="int8")
    target_text = transcribe(model, args.target)
    target_wer = round(float(wer(norm(args.text), norm(target_text))) if target_text else 1.0, 4)
    row = {
        "id": args.target.name,
        "file": str(args.target),
        "wer": target_wer,
        "transcript": target_text,
        "mos": sm.score(str(args.target), ["utmos", "dnsmos", "nisqa"]),
        "structural": structural(args.target),
    }
    if args.source is not None:
        row["mos"].update(sm.score(str(args.target), ["stoi", "estoi"], ref=str(args.source)))
        source_text = transcribe(model, args.source)
        baseline = round(float(wer(norm(args.text), norm(source_text))) if source_text else 1.0, 4)
        row["source"] = str(args.source)
        row["source_transcript"] = source_text
        row["baseline_wer"] = baseline
    else:
        baseline = 0.0 if args.baseline_wer is None else args.baseline_wer
        row["baseline_wer"] = baseline

    gate_row = row
    if args.mode == "openvoice":
        gate_row = dict(row)
        gate_row["mos"] = {k: v for k, v in row["mos"].items() if k not in ("stoi", "estoi")}
    row["gate"] = gate(gate_row, rules, baseline)
    row["gate"]["mode"] = args.mode
    if args.mode == "openvoice":
        row["gate"]["stoi_informational"] = row["mos"].get("stoi")
        row["gate"]["note"] = "STOI/ESTOI are informational across different voices; clipping, WER, and quality predictors are gated."
    out = {"gate": "structural-v1", "mode": args.mode, "rules": rules, "rows": [row]}
    print(json.dumps(out, ensure_ascii=False, indent=2))
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return 1 if row["gate"]["status"] == "fail" else 0


if __name__ == "__main__":
    raise SystemExit(main())
