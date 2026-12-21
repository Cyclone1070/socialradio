#!/usr/bin/env python3
"""Generate the eight acted base-8 target reference clips through the deployed worker.

    VOICE_RENDERER_URL=... VOICE_RENDERER_TOKEN=... python tts/renderer/generate_reference_clips.py

This is an offline, one-time asset build. It calls the same authenticated
/v1/render contract using direct voices only, verifies every clip is a 10-20 s
canonical WAV, and records the generation parameters next to the clips.
"""
from __future__ import annotations

import argparse
import email.parser
import email.policy
import hashlib
import io
import json
import os
import sys
import urllib.request
import wave
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tts.renderer.contract import SpeechRenderJob

DEFAULT_OUT = ROOT / "tts" / "derived" / "references"
DEFAULT_RECORD = ROOT / "tts" / "derived" / "reference-generation.json"

VOICES = ("nina", "sofia", "aliya", "maya", "omar", "jon", "bob", "sam")
REFERENCE_TEXT = (
    "The city doesn’t really go quiet at night. It just changes hands. "
    "The people who keep it running come out, and the people who own it go to bed."
)
REFERENCE_STYLE = "dramatic"
REFERENCE_PACE = "slow"
REFERENCE_SEED = 20261221


def build_job() -> dict:
    return SpeechRenderJob.model_validate({
        "protocolVersion": 1,
        "jobId": "reference-generation-2026-12-21",
        "voiceCatalogVersion": "reference-generation",
        "turns": [
            {
                "turnId": f"reference-{voice}",
                "text": REFERENCE_TEXT,
                "language": "en",
                "delivery": {"style": REFERENCE_STYLE, "pace": REFERENCE_PACE},
                "seed": REFERENCE_SEED,
                "voice": {"kind": "direct", "performer": voice},
            }
            for voice in VOICES
        ],
        "output": {
            "encoding": "wav",
            "sampleRate": 24000,
            "channels": 1,
            "sampleFormat": "pcm_s16le",
        },
    }).model_dump(by_alias=True)


def multipart_parts(content_type: str, body: bytes) -> list:
    header = b"Content-Type: " + content_type.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n"
    message = email.parser.BytesParser(policy=email.policy.default).parsebytes(header + body)
    if not message.is_multipart():
        raise ValueError("worker response is not multipart")
    return list(message.iter_parts())


def duration_seconds(data: bytes) -> float:
    with wave.open(io.BytesIO(data), "rb") as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, 24000):
            raise ValueError("reference response is not 24 kHz mono PCM16")
        return wav.getnframes() / wav.getframerate()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("VOICE_RENDERER_URL"))
    parser.add_argument("--token", default=os.environ.get("VOICE_RENDERER_TOKEN"))
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--record", type=Path, default=DEFAULT_RECORD)
    args = parser.parse_args()
    if not args.url or not args.token:
        raise SystemExit("VOICE_RENDERER_URL and VOICE_RENDERER_TOKEN are required")

    request = urllib.request.Request(
        args.url.rstrip("/") + "/v1/render",
        data=json.dumps(build_job()).encode(),
        headers={
            "authorization": f"Bearer {args.token}",
            "content-type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=900) as response:
        content_type = response.headers.get("content-type", "")
        body = response.read()
    parts = multipart_parts(content_type, body)
    manifest_part = next(
        (
            part
            for part in parts
            if part.get_param("name", header="content-disposition") == "manifest"
        ),
        None,
    )
    if manifest_part is None:
        raise ValueError("response has no manifest part")
    manifest = json.loads(manifest_part.get_payload(decode=True))
    if manifest["rendererId"] != "libra-openvoice-v2":
        raise ValueError(f"unexpected renderer {manifest['rendererId']!r}")
    expected_turns = [f"reference-{voice}" for voice in VOICES]
    if [clip["turnId"] for clip in manifest["clips"]] != expected_turns:
        raise ValueError("worker did not return all eight reference clips in order")

    by_part = {
        part.get_param("name", header="content-disposition"): part.get_payload(decode=True)
        for part in parts
        if part.get_param("name", header="content-disposition") != "manifest"
    }
    args.out.mkdir(parents=True, exist_ok=True)
    clips = []
    for clip in manifest["clips"]:
        voice = clip["turnId"].removeprefix("reference-")
        if voice not in VOICES:
            raise ValueError(f"unexpected reference turn {clip['turnId']!r}")
        data = by_part[clip["part"]]
        seconds = duration_seconds(data)
        if not 10.0 <= seconds <= 20.0:
            raise ValueError(f"{voice} reference is {seconds:.2f}s, not 10-20s")
        path = args.out / f"{voice}.wav"
        path.write_bytes(data)
        clips.append(
            {
                "id": voice,
                "target": voice,
                "path": str(path.relative_to(ROOT)),
                "sha256": hashlib.sha256(data).hexdigest(),
                "durationSeconds": round(seconds, 3),
            }
        )
        print(f"{voice}: {seconds:.2f}s {len(data)} bytes")

    record = {
        "model": "Libra-TTS 0.1.1 via worker libra-openvoice-v2",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "text": REFERENCE_TEXT,
        "style": REFERENCE_STYLE,
        "pace": REFERENCE_PACE,
        "seed": REFERENCE_SEED,
        "clips": clips,
    }
    args.record.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(clips)} references and {args.record}")


if __name__ == "__main__":
    main()
