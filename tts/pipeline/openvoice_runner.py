"""Convert base-host performances to target timbres with OpenVoice V2.

Approved configuration: OpenVoice V2, tau 0.3, watermark disabled.
The target references must be clean, acted Libra renders from the eight base
voices (see docs/tts/cast.md); do not use web/external reference clips.

Usage (from the repository root):
    OPENVOICE_SOURCE=tts/base-voices/bob.wav \
    OPENVOICE_REFS=tts/base-voices/nina.wav \
    OPENVOICE_OUT=/tmp/openvoice-out \
    modal run tts/pipeline/openvoice_runner.py

OPENVOICE_REFS accepts a comma-separated list or a directory of WAVs.
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path

import modal

APP_NAME = "late-line-openvoice"
DEFAULT_SOURCE = "tts/base-voices/bob.wav"
DEFAULT_REFS = "tts/base-voices/nina.wav"
DEFAULT_OUT = "tts/pipeline/out/openvoice"

app = modal.App(APP_NAME)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "ffmpeg", "libsndfile1", "build-essential", "wget", "unzip", "sox", "libsox-fmt-all")
    .run_commands(
        "pip install --upgrade pip setuptools wheel",
        "pip install torch==2.4.0 torchvision==0.19.0 torchaudio==2.4.0 --index-url https://download.pytorch.org/whl/cu124",
        "pip install numpy==1.26.4 scipy==1.13.1 librosa==0.10.2 soundfile==0.12.1 pydub==0.25.1 webrtcvad==2.0.10 tqdm==4.66.4 eng-to-ipa inflect unidecode pypinyin==0.50.0 cn2an==0.5.22 jieba==0.42.1 langid==1.1.6 wavmark==0.0.3 \"setuptools<81\"",
    )
    .run_commands(
        "git clone --depth 1 https://github.com/myshell-ai/OpenVoice.git /opt/OpenVoice",
    )
    .run_commands(
        "mkdir -p /root/.cache/torch/hub/checkpoints /opt/OpenVoice/checkpoints_v2",
        "mkdir -p /opt/OpenVoice/checkpoints_v2/converter && cd /opt/OpenVoice/checkpoints_v2/converter && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/config.json && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/checkpoint.pth",
    )
)


@app.function(image=image, gpu="L4", timeout=900, scaledown_window=60)
def convert(source_wav: bytes, refs: dict[str, bytes], tau: float = 0.3) -> dict:
    """Run OpenVoice V2 on one source performance and one or more target refs."""
    import soundfile as sf
    import torch

    import sys

    sys.path.insert(0, "/opt/OpenVoice")
    from openvoice.api import ToneColorConverter

    device = "cuda" if torch.cuda.is_available() else "cpu"
    ckpt = "/opt/OpenVoice/checkpoints_v2/converter"
    t0 = time.time()
    converter = ToneColorConverter(f"{ckpt}/config.json", device=device)
    converter.watermark_model = None
    converter.load_ckpt(f"{ckpt}/checkpoint.pth")
    load_s = time.time() - t0

    src_path = Path("/tmp/openvoice-source.wav")
    src_path.write_bytes(source_wav)
    t1 = time.time()
    src_se = converter.extract_se(str(src_path))
    src_extract_s = time.time() - t1

    out = {"source": "source.wav", "tau": tau, "load_s": round(load_s, 2), "src_extract_s": round(src_extract_s, 2), "targets": {}}
    for name, ref_bytes in refs.items():
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", name):
            raise ValueError(f"unsafe target name: {name!r}")
        ref_path = Path("/tmp") / f"ref-{name}.wav"
        ref_path.write_bytes(ref_bytes)
        t2 = time.time()
        tgt_se = converter.extract_se(str(ref_path))
        tgt_extract_s = time.time() - t2
        out_path = Path("/tmp") / f"out-{name}.wav"
        t3 = time.time()
        converter.convert(
            audio_src_path=str(src_path),
            src_se=src_se,
            tgt_se=tgt_se,
            output_path=str(out_path),
            tau=tau,
            message=f"late-line-derived-{name}",
        )
        convert_s = time.time() - t3
        info = sf.info(str(out_path))
        out["targets"][name] = {
            "wav": out_path.read_bytes(),
            "sample_rate": int(info.samplerate),
            "duration_s": round(info.duration, 3),
            "tgt_extract_s": round(tgt_extract_s, 2),
            "convert_s": round(convert_s, 3),
        }
    return out


def _write_wav(path: Path, wav_bytes: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(wav_bytes)


@app.local_entrypoint()
def main() -> None:
    source_path = Path(os.environ.get("OPENVOICE_SOURCE", DEFAULT_SOURCE))
    refs_spec = os.environ.get("OPENVOICE_REFS", DEFAULT_REFS)
    out_dir = Path(os.environ.get("OPENVOICE_OUT", DEFAULT_OUT))
    source_bytes = source_path.read_bytes()

    refs: dict[str, bytes] = {}
    ref_paths: list[Path] = []
    spec = Path(refs_spec)
    if spec.is_dir():
        ref_paths = sorted(p for p in spec.glob("*.wav") if p.resolve() != source_path.resolve())
    else:
        ref_paths = [Path(p.strip()) for p in refs_spec.split(",") if p.strip()]
    for p in ref_paths:
        refs[p.stem] = p.read_bytes()
    if not refs:
        raise SystemExit(f"no target references found in {refs_spec!r}")

    result = convert.remote(source_bytes, refs)
    out_dir.mkdir(parents=True, exist_ok=True)
    summary = {
        "source": str(source_path),
        "tau": result["tau"],
        "load_s": result["load_s"],
        "src_extract_s": result["src_extract_s"],
        "targets": {},
    }
    for name, row in result["targets"].items():
        _write_wav(out_dir / f"{name}.wav", row["wav"])
        summary["targets"][name] = {k: v for k, v in row.items() if k != "wav"}
    (out_dir / "manifest.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))
