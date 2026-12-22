"""Re-render prompt 7 at several batch sizes to see whether the repeated word is stable or batch-dependent."""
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

from tts.renderer.batching_benchmark import hf_cache, image, sample_turns, synthesize_batched, synthesize_per_turn

app = modal.App("late-line-tts-stutter-probe")


@app.function(image=image, gpu="L4", timeout=1200, scaledown_window=15,
              volumes={"/root/.cache/huggingface": hf_cache})
def probe(batch_sizes: list[int]) -> dict:
    import soundfile as sf
    from libra_tts import LibraTTS

    turns = sample_turns(128)
    model = LibraTTS(backend="cuda", batch_size=16)
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)

    def wav(samples):
        b = io.BytesIO()
        sf.write(b, samples, model.sample_rate, format="WAV", subtype="PCM_16")
        return b.getvalue()

    out = {"turns": 128, "index": 7, "batchSize": None, "audio": {}, "lengths": {}}
    baseline = synthesize_per_turn(model, turns)
    out["audio"]["per-turn"] = wav(baseline[7])
    out["lengths"]["per-turn"] = len(baseline[7])
    for size in batch_sizes:
        result = synthesize_batched(model, turns, size)
        out["audio"][str(size)] = wav(result[7])
        out["lengths"][str(size)] = len(result[7])
    return out


@app.local_entrypoint()
def main():
    sizes = [int(x) for x in os.environ.get("STUTTER_BATCHES", "1,8,16,32,64,128").split(",")]
    result = probe.remote(batch_sizes=sizes)
    folder = Path("/tmp/late-line-stutter"); folder.mkdir(exist_ok=True)
    for name, content in result["audio"].items(): (folder / f"turn07-{name}.wav").write_bytes(content)
    (folder / "lengths.json").write_text(json.dumps(result["lengths"], indent=2) + "\n")
    print(json.dumps(result["lengths"], indent=2))
