"""Render all 128 synth prompts at per-turn, batch-64 and batch-128 and return WAVs for ASR audit."""
from __future__ import annotations

import io
import struct
import sys
import zipfile
from pathlib import Path

import modal

_HERE = Path(__file__).resolve().parent
ROOT = next((p for p in (_HERE, *_HERE.parents) if (p / "tts").is_dir()), _HERE)
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tts.renderer.batching_benchmark import hf_cache, image, sample_turns, synthesize_batched, synthesize_per_turn

app = modal.App("late-line-tts-batch-quality-all128")


def _wav(samples, sample_rate):
    import soundfile as sf
    b = io.BytesIO()
    sf.write(b, samples, sample_rate, format="WAV", subtype="PCM_16")
    return b.getvalue()


@app.function(image=image, gpu="L4", timeout=1200, scaledown_window=15,
              volumes={"/root/.cache/huggingface": hf_cache})
def render_all() -> dict:
    from libra_tts import LibraTTS

    turns = sample_turns(128)
    model = LibraTTS(backend="cuda", batch_size=16)
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)

    groups = {}
    groups["per-turn"] = synthesize_per_turn(model, turns)
    groups["64"] = synthesize_batched(model, turns, 64)
    groups["128"] = synthesize_batched(model, turns, 128)

    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        for name, group in groups.items():
            for i, samples in enumerate(group):
                z.writestr(f"{name}/turn-{i:03d}.wav", _wav(samples, model.sample_rate))
    result = {"turns": 128, "zip": zbuf.getvalue(), "lengths": {k: [len(a) for a in g] for k, g in groups.items()}}
    return result


@app.local_entrypoint()
def main():
    result = render_all.remote()
    Path("/tmp/late-line-quality-all128.zip").write_bytes(result["zip"])
    import json
    Path("/tmp/late-line-quality-all128-lengths.json").write_text(json.dumps(result["lengths"], indent=2) + "\n")
    print("wrote", len(result["zip"]), "bytes")
