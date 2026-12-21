"""Deploy the authenticated late-line speech render worker on Modal.

    modal deploy tts/renderer/modal_app.py

The worker owns GPU compute only: Libra-TTS 0.1.1 (CUDA) and OpenVoice V2.
It has no app, database, storage or channel credentials. The only secret it
reads is VOICE_RENDERER_TOKEN, which authenticates /v1/render.
"""
from __future__ import annotations

from pathlib import Path

import modal

APP_NAME = "late-line-tts-renderer"
LIBRA_COMMIT = "2642632179db91866041ba1a90d0988705217a09"
OPENVOICE_COMMIT = "74a1d147b17a8c3092dd5430504bd83ef6c7eb23"
_HERE = Path(__file__).resolve().parent
ROOT = next((p for p in (_HERE, *_HERE.parents) if (p / "tts").is_dir()), _HERE)

app = modal.App(APP_NAME)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install(
        "git",
        "ffmpeg",
        "libsndfile1",
        "build-essential",
        "wget",
        "unzip",
        "sox",
        "libsox-fmt-all",
    )
    .run_commands(
        "pip install --upgrade pip setuptools wheel",
        "pip install torch==2.5.1 torchvision==0.20.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cu124",
        "pip install numpy==1.26.4 scipy==1.13.1 librosa==0.10.2 soundfile==0.12.1 pydub==0.25.1 webrtcvad==2.0.10 tqdm==4.66.4 eng-to-ipa inflect unidecode pypinyin==0.50.0 cn2an==0.5.22 jieba==0.42.1 langid==1.1.6 wavmark==0.0.3 tokenizers==0.20.3 \"setuptools<81\"",
        f"pip install 'libra-tts[cuda] @ git+https://github.com/ekambrar100/Libra-TTS@{LIBRA_COMMIT}'",
        "pip install 'fastapi==0.118.0' 'pydantic==2.12.5'",
    )
    .run_commands(
        f"git clone https://github.com/myshell-ai/OpenVoice.git /opt/OpenVoice",
        f"git -C /opt/OpenVoice checkout {OPENVOICE_COMMIT}",
        "mkdir -p /opt/OpenVoice/checkpoints_v2/converter /root/.cache/huggingface",
        "cd /opt/OpenVoice/checkpoints_v2/converter && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/config.json && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/main/converter/checkpoint.pth",
    )
    .env(
        {
            "HF_HOME": "/root/.cache/huggingface",
            "PYTHONPATH": "/root",
            "TOKENIZERS_PARALLELISM": "false",
        }
    )
    .add_local_dir(ROOT / "tts", "/root/tts", copy=False)
)

hf_cache = modal.Volume.from_name(
    "late-line-tts-renderer-hf-cache", create_if_missing=True
)
renderer_secret = modal.Secret.from_name("voice-renderer-token")


@app.function(
    image=image,
    gpu="L4",
    timeout=900,
    scaledown_window=60,
    max_containers=1,
    volumes={"/root/.cache/huggingface": hf_cache},
    secrets=[renderer_secret],
)
@modal.asgi_app()
def renderer():
    from tts.renderer.api import create_api
    from tts.renderer.engine import RenderEngine

    return create_api(RenderEngine())
