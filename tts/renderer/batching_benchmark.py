"""Measure Libra-TTS turn-by-turn calls vs cross-turn prompt batching on the real L4.

    modal run tts/renderer/batching_benchmark.py

Measurement-only Modal app. Same image, pinned model and model cache volume as
the production worker; no writes to the production service. The current public
LibraTTS.synthesize path is compared with a batch path that builds utterance
prompts for every turn (the same code libra_tts.api uses) and calls
backend.generate once per micro-batch. Seeds, caps and post-processing mirror
the upstream implementation.
"""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any

import modal

_HERE = Path(__file__).resolve().parent
ROOT = next((p for p in (_HERE, *_HERE.parents) if (p / "tts").is_dir()), _HERE)
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tts.renderer.modal_app import hf_cache, image

app = modal.App("late-line-tts-batching-benchmark")


def sample_turns(count: int = 32) -> list[dict[str, Any]]:
    texts = [
        "The city doesn't really go quiet at night.",
        "It just changes hands, block by block.",
        "Listeners call in with the small stories that make a neighbourhood.",
        "A bus driver knows which street floods first.",
        "The night crew sees a different city from the rest of us.",
        "Someone left a light on over the corner shop again.",
        "We should hear what the people on the late shift have to say.",
        "That is the question that keeps this show on the air.",
        "A quiet street can hide the loudest story in town.",
        "The morning will come whether we are ready for it or not.",
        "Here is what the records say about that building.",
        "She has lived on the same corner for forty years.",
        "The council says the work begins next month.",
        "Caller after caller tells us the same thing tonight.",
        "We will take a short break and come right back with more.",
        "Thanks for listening, and keep your radios close.",
    ]
    styles = ("warm", "serious", "documentary", "wry", "calm", "excited", "sad", "tender")
    voices = ("nina", "sam", "nina", "sam", "bob", "nina", "sam", "nina")
    paces: list[str | None] = [None, "slow", None, "fast"]
    return [
        {
            "turnId": f"turn-{i}",
            "text": texts[i % len(texts)],
            "voice": voices[i % len(voices)],
            "style": styles[i % len(styles)],
            "pace": paces[i % len(paces)],
            "seed": 20261221 + i,
        }
        for i in range(count)
    ]


def _turn_prompts(model, turn: dict[str, Any]) -> dict[str, Any]:
    from libra_tts.prompt import build_prompt

    cfg = model.cfg
    lang = "en"
    instruction = cfg.style_text(turn["style"], turn["pace"])
    style_ids = model.tok.encode_style(instruction) if instruction else None
    utts = list(model.front.utterances(turn["text"], lang))
    prompts = [
        build_prompt(cfg, model.front.encode(text, lang), turn["voice"], lang, style_ids)
        for text in utts
    ]
    est = [len(text) / cfg.language(lang)["chars_per_second"] * cfg.frame_rate for text in utts]
    caps = [min(cfg.max_frames, int(e * 2.5) + 75) for e in est]
    seeds = [(turn["seed"] * 1000003 + 7919 * i) & 0x7FFFFFFF for i in range(len(utts))]
    return {"prompts": prompts, "est": est, "caps": caps, "seeds": seeds}


def synthesize_batched(model, turns: list[dict[str, Any]], batch_size: int):
    """All script prompts -> backend.generate micro-batches -> per-turn samples."""
    import numpy as np

    cfg = model.cfg
    plans = [_turn_prompts(model, turn) for turn in turns]
    queue: list[tuple[Any, int, int]] = [
        (prompt, seed, cap)
        for plan in plans
        for prompt, seed, cap in zip(plan["prompts"], plan["seeds"], plan["caps"])
    ]
    codes: list[Any] = []
    for start in range(0, len(queue), batch_size):
        part = queue[start : start + batch_size]
        generated = model.backend.generate(
            [item[0] for item in part],
            [item[1] for item in part],
            [item[2] for item in part],
            cfg.sampling,
        )
        codes.extend(generated)

    from libra_tts.api import end_run_on

    pause = np.zeros(int(0.3 * model.sample_rate), np.float32)
    out: list[Any] = []
    at = 0
    for plan in plans:
        pieces: list[Any] = []
        for est in plan["est"]:
            audio = model.backend.decode(codes[at])
            at += 1
            pieces.append(end_run_on(audio, est, model.sample_rate, cfg.frame_rate))
            pieces.append(pause)
        out.append(np.concatenate(pieces[:-1]))
    return out


def synthesize_per_turn(model, turns: list[dict[str, Any]]):
    return [
        model.synthesize(
            turn["text"],
            voice=turn["voice"],
            lang="en",
            style=turn["style"],
            pace=turn["pace"],
            seed=turn["seed"],
        )
        for turn in turns
    ]


def compare_lengths(name: str, baseline, batched):
    import numpy as np

    issues = []
    correlations = []
    for i, (a, b) in enumerate(zip(baseline, batched)):
        if len(a) == len(b) and np.array_equal(a, b):
            correlations.append(1.0)
        elif len(a) == len(b):
            correlations.append(float(np.corrcoef(a, b)[0, 1]))
        else:
            issues.append({"turn": i, "baselineSamples": len(a), "batchedSamples": len(b)})
    return {
        "name": name,
        "turnsSameShape": len(baseline) - len(issues),
        "turnsLengthMismatch": issues[:5],
        "sampleCorrelationMin": min(correlations) if correlations else None,
    }


@app.function(
    image=image,
    gpu="L4",
    timeout=900,
    scaledown_window=15,
    volumes={"/root/.cache/huggingface": hf_cache},
)
def benchmark(
    turns_count: int = 32, batch_sizes: list[int] | None = None
) -> dict[str, Any]:
    import torch
    from libra_tts import LibraTTS

    torch.manual_seed(0)
    turns = sample_turns(turns_count)
    load_started = time.perf_counter()
    model = LibraTTS(backend="cuda", batch_size=16)
    torch.cuda.synchronize()
    load_s = time.perf_counter() - load_started

    # First call owns compile/graph capture; keep it out of the steady-state number.
    model.synthesize("Warm up.", voice="nina", lang="en", style="warm", seed=1)
    torch.cuda.synchronize()

    def timed(fn):
        torch.cuda.synchronize()
        torch.cuda.reset_peak_memory_stats()
        started = time.perf_counter()
        result = fn()
        torch.cuda.synchronize()
        return time.perf_counter() - started, torch.cuda.max_memory_allocated() / 2**30, result

    _ = synthesize_per_turn(model, turns[:1])
    per_rounds = [timed(lambda: synthesize_per_turn(model, turns)) for _ in range(2)]
    baseline = per_rounds[-1][2]
    audio_s = sum(len(a) for a in baseline) / model.sample_rate

    result: dict[str, Any] = {
        "model": "LibraTTS 0.1.1, cuda, constructor batch_size=16",
        "gpu": "L4",
        "turns": len(turns),
        "audioSecondsBaseline": round(audio_s, 2),
        "loadSeconds": round(load_s, 2),
        "baseline": {
            "secondsTimed": [round(x[0], 3) for x in per_rounds],
            "medianSeconds": round(sorted(x[0] for x in per_rounds)[0], 3),
            "peakVramGiB": round(per_rounds[-1][1], 2),
            "rtf": round(per_rounds[-1][0] / audio_s, 4),
        },
        "batched": {},
    }
    for size in (batch_sizes or [1, 8, 16, 32, 64]):
        _ = synthesize_batched(model, turns, size)  # warm its graph(s)
        rounds = [timed(lambda size=size: synthesize_batched(model, turns, size)) for _ in range(2)]
        elapsed = sorted(x[0] for x in rounds)[0]
        result["batched"][str(size)] = {
            "secondsTimed": [round(x[0], 3) for x in rounds],
            "medianSeconds": round(elapsed, 3),
            "peakVramGiB": round(rounds[-1][1], 2),
            "rtf": round(elapsed / audio_s, 4),
            "speedupVsBaseline": round(per_rounds[-1][0] / elapsed, 2),
            "comparison": compare_lengths(f"batch-{size}", baseline, rounds[-1][2]),
        }

    print("BATCH_BENCHMARK " + json.dumps(result, separators=(",", ":")))
    return result


@app.local_entrypoint()
def main():
    sizes = [int(x) for x in os.environ.get("BENCH_BATCH_SIZES", "1,8,16,32,64").split(",")]
    result = benchmark.remote(
        turns_count=int(os.environ.get("BENCH_TURNS", "32")), batch_sizes=sizes
    )
    print(json.dumps(result, indent=2))
