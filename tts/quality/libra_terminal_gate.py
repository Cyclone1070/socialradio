#!/usr/bin/env python3
"""Gate the Libra base voice clips for terminal thumps and edge steps."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent))
from libra_post import terminal_burst_span

ROOT = Path("tts/base-voices")


def main() -> int:
    rows = []
    failed = False
    for p in sorted(ROOT.glob("*.wav")):
        y, sr = sf.read(p, dtype="float64")
        y = y.reshape(-1)
        burst = terminal_burst_span(y, sr)
        end_step = abs(float(y[-1])) if len(y) else 0.0
        row = {
            "file": p.name,
            "duration_s": round(len(y) / sr, 3),
            "terminal_burst": None if burst is None else [round(burst[0] / sr, 3), round(burst[1] / sr, 3)],
            "end_sample": round(float(y[-1]), 6) if len(y) else None,
            "end_step": round(end_step, 6),
            "pass": burst is None and end_step <= 0.005,
        }
        failed |= not row["pass"]
        rows.append(row)
        print(json.dumps(row), flush=True)
    (ROOT / "terminal-gate.json").write_text(
        json.dumps({"rows": rows, "pass": not failed}, indent=2), encoding="utf-8"
    )
    print("PASS" if not failed else "FAIL")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
