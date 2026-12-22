"""Record wall time, stage timings, VRAM, SM/memory utilization, clocks, power and CPU for L4 batching."""
from __future__ import annotations

import json
import os
import resource
import statistics
import subprocess
import sys
import threading
import time
from pathlib import Path

import modal

_HERE = Path(__file__).resolve().parent
ROOT = next((p for p in (_HERE, *_HERE.parents) if (p / "tts").is_dir()), _HERE)
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tts.renderer.batching_benchmark import (
    _turn_prompts,
    hf_cache,
    image,
    sample_turns,
    synthesize_per_turn,
)

app = modal.App("late-line-tts-batching-telemetry")

# Fixed numeric nvidia-smi fields. fallback_fields is used if one is unsupported.
FIELDS = [
    "utilization.gpu", "utilization.memory", "memory.used", "memory.total",
    "clocks.current.sm", "clocks.max.sm", "clocks.current.memory", "clocks.max.memory",
    "power.draw", "power.limit", "temperature.gpu", "pstate",
]


def _nvidia_rows(fields):
    out = subprocess.run(
        ["nvidia-smi", f"--query-gpu={','.join(fields)}", "--format=csv,noheader,nounits"],
        capture_output=True, text=True, check=False,
    )
    if out.returncode != 0:
        raise RuntimeError(out.stderr.strip())
    return [line.strip() for line in out.stdout.splitlines() if line.strip()]


def _samples(fields, seconds):
    rows = []
    while True:
        try:
            raw = _nvidia_rows(fields)[0].split(",")
            row = {}
            for key, val in zip(fields, raw):
                val = val.strip()
                try: row[key] = float(val)
                except ValueError: row[key] = val
            rows.append(row)
        except Exception as exc:
            rows.append({"error": str(exc)[:200]})
        yield
        time.sleep(0.2)


def _summarise(rows, fields):
    out = {}
    for f in fields:
        vals = [r.get(f) for r in rows if isinstance(r.get(f), (int, float))]
        if vals:
            out[f] = {"mean": round(statistics.mean(vals), 2), "min": round(min(vals), 2), "max": round(max(vals), 2), "samples": len(vals)}
    return out


def _batched_timed(model, turns, batch_size):
    import numpy as np
    from libra_tts.api import end_run_on

    cfg = model.cfg
    prep0 = time.perf_counter()
    plans = [_turn_prompts(model, turn) for turn in turns]
    prep_s = time.perf_counter() - prep0
    queue = [
        (prompt, seed, cap)
        for plan in plans
        for prompt, seed, cap in zip(plan["prompts"], plan["seeds"], plan["caps"])
    ]
    gen_s = 0.0
    codes = []
    chunk_sizes = []
    for start in range(0, len(queue), batch_size):
        part = queue[start:start + batch_size]
        chunk_sizes.append(len(part))
        t = time.perf_counter()
        codes.extend(model.backend.generate(
            [item[0] for item in part], [item[1] for item in part],
            [item[2] for item in part], cfg.sampling,
        ))
        gen_s += time.perf_counter() - t
    dec0 = time.perf_counter()
    pause = np.zeros(int(0.3 * model.sample_rate), np.float32)
    out = []
    at = 0
    for plan in plans:
        pieces = []
        for est in plan["est"]:
            audio = model.backend.decode(codes[at])
            at += 1
            pieces.append(end_run_on(audio, est, model.sample_rate, cfg.frame_rate))
            pieces.append(pause)
        out.append(np.concatenate(pieces[:-1]))
    dec_s = time.perf_counter() - dec0
    return out, {
        "promptCount": len(queue), "chunkSizes": chunk_sizes,
        "promptLengthMin": min(len(p) for p in [q[0] for q in queue]),
        "promptLengthMax": max(len(p) for p in [q[0] for q in queue]),
        "prepSeconds": round(prep_s, 3), "generateSeconds": round(gen_s, 3),
        "decodeSeconds": round(dec_s, 3),
    }


@app.function(image=image, gpu="L4", timeout=1200, scaledown_window=15,
              volumes={"/root/.cache/huggingface": hf_cache})
def telemetry(turns_count: int = 128, batch_sizes: list[int] | None = None) -> dict:
    import torch
    from libra_tts import LibraTTS

    batch_sizes = batch_sizes or [32, 64, 128]
    model = LibraTTS(backend="cuda", batch_size=16)
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)
    turns = sample_turns(turns_count)

    # Check which optional fields this NVIDIA driver accepts; keep core fields.
    fields = list(FIELDS)
    try: _nvidia_rows(fields)
    except Exception:
        fields = [f for f in fields if f not in ("clocks.current.memory", "clocks.max.memory", "pstate")]

    def measure(name, fn):
        rows = []
        stop = threading.Event()
        def worker():
            while not stop.is_set():
                try:
                    raw = _nvidia_rows(fields)[0].split(",")
                    row = {}
                    for k, v in zip(fields, raw):
                        v = v.strip()
                        try: row[k] = float(v)
                        except ValueError: row[k] = v
                    rows.append(row)
                except Exception as exc: rows.append({"error": str(exc)[:200]})
                stop.wait(0.2)
        th = threading.Thread(target=worker, daemon=True); th.start()
        torch.cuda.synchronize(); torch.cuda.reset_peak_memory_stats()
        r0 = resource.getrusage(resource.RUSAGE_SELF); t0 = time.perf_counter()
        result = fn()
        torch.cuda.synchronize(); elapsed = time.perf_counter() - t0
        r1 = resource.getrusage(resource.RUSAGE_SELF)
        stop.set(); th.join(timeout=2)
        stages = None
        audio = result
        if isinstance(result, tuple) and len(result) == 2 and isinstance(result[1], dict):
            audio, stages = result
        audio_seconds = round(sum(len(x) for x in audio) / model.sample_rate, 2)
        return {
            "name": name, "seconds": round(elapsed, 3), "audioSeconds": audio_seconds,
            "rtf": round(elapsed / audio_seconds, 4), "stages": stages,
            "cpuUserSeconds": round(r1.ru_utime-r0.ru_utime, 2),
            "cpuSystemSeconds": round(r1.ru_stime-r0.ru_stime, 2),
            "cpuUsedPerWall": round((r1.ru_utime-r0.ru_utime+r1.ru_stime-r0.ru_stime)/elapsed, 2),
            "peakAllocatedGiB": round(torch.cuda.max_memory_allocated()/2**30, 2),
            "peakReservedGiB": round(torch.cuda.max_memory_reserved()/2**30, 2),
            "nvidia": _summarise(rows, fields),
            "nvidiaSampleCount": len(rows),
        }

    out = {"turns": turns_count, "gpu": torch.cuda.get_device_name(0),
           "deviceGiB": round(torch.cuda.get_device_properties(0).total_memory/2**30, 2),
           "configs": {}}
    # Baseline: first call captures graphs; timing run second.
    measure("baseline-warm", lambda: synthesize_per_turn(model, turns))
    out["configs"]["baseline"] = measure("baseline", lambda: synthesize_per_turn(model, turns))

    for size in batch_sizes:
        # warm/capture for this (batch size, seq bucket) before measuring
        measure(f"warm-batch-{size}", lambda size=size: _batched_timed(model, turns, size))
        measured = measure(f"batch-{size}", lambda size=size: _batched_timed(model, turns, size))
        out["configs"][str(size)] = measured
    return out


@app.local_entrypoint()
def main():
    sizes = [int(x) for x in os.environ.get("BENCH_BATCH_SIZES", "32,64,128").split(",")]
    print(json.dumps(telemetry.remote(turns_count=int(os.environ.get("BENCH_TURNS", "128")), batch_sizes=sizes), indent=2))
