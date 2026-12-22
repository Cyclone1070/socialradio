"""Probe how large an L4 prompt batch can be before CUDA memory fails.

    BENCH_BATCH_SIZE=384 modal run tts/renderer/batching_capacity_probe.py
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import modal

_HERE = Path(__file__).resolve().parent
ROOT = next((p for p in (_HERE, *_HERE.parents) if (p / "tts").is_dir()), _HERE)
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tts.renderer.batching_benchmark import (
    hf_cache,
    image,
    sample_turns,
    synthesize_batched,
)

app = modal.App("late-line-tts-batching-capacity-probe")


@app.function(
    image=image,
    gpu="L4",
    timeout=900,
    scaledown_window=15,
    volumes={"/root/.cache/huggingface": hf_cache},
)
def capacity(batch_size: int = 384) -> dict:
    import torch
    from libra_tts import LibraTTS

    model = LibraTTS(backend="cuda", batch_size=16)
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)
    turns = sample_turns(batch_size)
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    try:
        synthesize_batched(model, turns, batch_size)
        torch.cuda.synchronize()
        return {
            "batchSize": batch_size,
            "dispatchedPrompts": len(turns),
            "ok": True,
            "seconds": round(time.perf_counter() - started, 2),
            "peakVramGiB": round(torch.cuda.max_memory_allocated() / 2**30, 2),
            "deviceGiB": round(
                torch.cuda.get_device_properties(0).total_memory / 2**30, 2
            ),
        }
    except torch.cuda.OutOfMemoryError as error:
        torch.cuda.empty_cache()
        return {
            "batchSize": batch_size,
            "ok": False,
            "error": type(error).__name__,
            "message": str(error)[:500],
            "peakVramGiB": round(torch.cuda.max_memory_allocated() / 2**30, 2),
            "deviceGiB": round(
                torch.cuda.get_device_properties(0).total_memory / 2**30, 2
            ),
        }


@app.local_entrypoint()
def main():
    result = capacity.remote(batch_size=int(os.environ.get("BENCH_BATCH_SIZE", "384")))
    print(json.dumps(result, indent=2))
