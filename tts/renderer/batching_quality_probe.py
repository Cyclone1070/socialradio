"""Return baseline and largest-batch WAVs for the approved quality gate.

    BENCH_TURNS=256 BENCH_BATCH_SIZE=256 modal run tts/renderer/batching_quality_probe.py
"""
from __future__ import annotations

import io
import json
import os
import sys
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
    synthesize_per_turn,
)

app = modal.App("late-line-tts-batching-quality-probe")


@app.function(
    image=image,
    gpu="L4",
    timeout=1200,
    scaledown_window=15,
    volumes={"/root/.cache/huggingface": hf_cache},
)
def quality_probe(
    turns_count: int = 256, batch_size: int = 256, indices: list[int] | None = None
) -> dict:
    import soundfile as sf
    from libra_tts import LibraTTS

    turns = sample_turns(turns_count)
    model = LibraTTS(backend="cuda", batch_size=16)
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)

    baseline = synthesize_per_turn(model, turns)
    batched = synthesize_batched(model, turns, batch_size)
    indices = indices if indices is not None else list(range(0, turns_count, max(1, turns_count // 8)))[:8]

    def wav_bytes(samples) -> bytes:
        buf = io.BytesIO()
        sf.write(buf, samples, model.sample_rate, format="WAV", subtype="PCM_16")
        return buf.getvalue()

    return {
        "turnsCount": turns_count,
        "batchSize": batch_size,
        "sampleRate": model.sample_rate,
        "indices": indices,
        "texts": [turns[i]["text"] for i in indices],
        "lengths": [
            [len(a), len(b)] for a, b in zip(baseline, batched)
        ],
        "baseline": [wav_bytes(baseline[i]) for i in indices],
        "batched": [wav_bytes(batched[i]) for i in indices],
    }


@app.local_entrypoint()
def main():
    raw_indices = os.environ.get("QUALITY_INDICES")
    indices = [int(x) for x in raw_indices.split(",")] if raw_indices else None
    result = quality_probe.remote(
        turns_count=int(os.environ.get("BENCH_TURNS", "256")),
        batch_size=int(os.environ.get("BENCH_BATCH_SIZE", "256")),
        indices=indices,
    )
    out = Path(os.environ.get("QUALITY_OUT", "/tmp/late-line-batching-quality"))
    out.mkdir(parents=True, exist_ok=True)
    for kind in ("baseline", "batched"):
        (out / kind).mkdir(exist_ok=True)
        for index, wav in zip(result["indices"], result[kind]):
            (out / kind / f"turn-{index:03d}.wav").write_bytes(wav)
    meta = {key: result[key] for key in ("turnsCount", "batchSize", "indices", "texts", "lengths", "sampleRate")}
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"wrote {len(result['indices'])} baseline/batch pairs to {out}")
    print(json.dumps({**meta, "lengths": meta["lengths"][:8]}, indent=2))
