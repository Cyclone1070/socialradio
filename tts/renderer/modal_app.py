"""Deploy the authenticated late-line speech render worker on Modal.

    modal deploy tts/renderer/modal_app.py

The worker owns GPU compute only: Libra-TTS 0.1.1 (CUDA) and OpenVoice V2.
It has no app, database, storage or channel credentials. The only secret it
reads is VOICE_RENDERER_TOKEN, which authenticates /v1/render.
"""
from __future__ import annotations

import logging
from pathlib import Path

import modal

APP_NAME = "late-line-tts-renderer"
LIBRA_COMMIT = "2642632179db91866041ba1a90d0988705217a09"
OPENVOICE_COMMIT = "74a1d147b17a8c3092dd5430504bd83ef6c7eb23"
OPENVOICE_HF_REVISION = "f36e7edfe1684461a8343844af60babc2efbb727"
OPENVOICE_CONFIG_SHA256 = "9dfff60350b8c63f2c664efd92a61b2516efb22671466960f0e5dfebd881fa47"
OPENVOICE_CHECKPOINT_SHA256 = "9652c27e92b6b2a91632590ac9962ef7ae2b712e5c5b7f4c34ec55ee2b37ab9e"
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
        "pip install 'fastapi==0.118.0' 'pydantic==2.12.5' 'faster-whisper==1.2.1'",
    )
    .run_commands(
        f"git clone https://github.com/myshell-ai/OpenVoice.git /opt/OpenVoice",
        f"git -C /opt/OpenVoice checkout {OPENVOICE_COMMIT}",
        "mkdir -p /opt/OpenVoice/checkpoints_v2/converter /root/.cache/huggingface",
        f"cd /opt/OpenVoice/checkpoints_v2/converter && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/{OPENVOICE_HF_REVISION}/converter/config.json && wget -q https://huggingface.co/myshell-ai/OpenVoiceV2/resolve/{OPENVOICE_HF_REVISION}/converter/checkpoint.pth",
        f"cd /opt/OpenVoice/checkpoints_v2/converter && echo '{OPENVOICE_CONFIG_SHA256}  config.json' | sha256sum -c - && echo '{OPENVOICE_CHECKPOINT_SHA256}  checkpoint.pth' | sha256sum -c -",
    )
    .env(
        {
            "HF_HOME": "/root/.cache/huggingface",
            # Both caches otherwise live in the ephemeral filesystem and every
            # container pays TorchInductor/Triton compile time again. Keep
            # them in the same Modal volume as the model weights.
            "TORCHINDUCTOR_CACHE_DIR": "/root/.cache/huggingface/torchinductor",
            "TRITON_CACHE_DIR": "/root/.cache/huggingface/triton",
            # Upstream default torch.compile stays on: disabling it saved
            # ~5s cold in a four-turn test but made warm synthesis ~25% slower.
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
    # The idle window is billed. Fifteen seconds still catches a quick retry
    # or a pair of slot fills; a full container is too expensive to hold
    # through the quiet stretch between station sweeps.
    scaledown_window=15,
    max_containers=1,
    volumes={"/root/.cache/huggingface": hf_cache},
    secrets=[renderer_secret],
)
@modal.asgi_app()
def renderer():
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    from tts.renderer.api import create_api
    from tts.renderer.engine import RenderEngine
    from tts.renderer.transcript_guard import WhisperTranscriptGuard

    return create_api(RenderEngine(transcript_guard=WhisperTranscriptGuard()))
