"""Regenerate the eight fixed Libra base voice samples (no style, pace, or reference)."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "quality"))
from libra_post import finish, remove_terminal_burst
from libra_tts import LibraTTS

OUT = Path("tts/base-voices")
TEXT = "The city doesn’t really go quiet at night. It just changes hands. The people who keep it running come out, and the people who own it go to bed."
VOICES = [
    ("nina", "female"),
    ("sofia", "female"),
    ("aliya", "female"),
    ("maya", "female"),
    ("omar", "male"),
    ("jon", "male"),
    ("bob", "male"),
    ("sam", "male"),
]


def words(text: str) -> int:
    return len(re.findall(r"[A-Za-z0-9’']+", text))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    tts = LibraTTS(backend="onnx", threads=8)
    print(f"[load] sr={tts.sample_rate}", flush=True)
    clips = []
    for voice, gender in VOICES:
        wav = tts.synthesize(TEXT, voice=voice, seed=42)
        wav, _ = remove_terminal_burst(wav, tts.sample_rate)
        wav = finish(wav, tts.sample_rate)
        duration = len(wav) / tts.sample_rate
        path = OUT / f"{voice}.wav"
        sf.write(path, wav, tts.sample_rate, subtype="PCM_16")
        clip = {
            "voice": voice,
            "gender": gender,
            "audio_s": round(duration, 3),
            "wpm": round(words(TEXT) / duration * 60, 1),
            "path": str(path),
        }
        clips.append(clip)
        print(json.dumps(clip), flush=True)

    manifest = {
        "model": "Ekam/Libra-TTS",
        "mode": "fixed voices, no style, no pace, no tags, no reference",
        "sr": tts.sample_rate,
        "text": TEXT,
        "generator": "tts/pipeline/libra_base_voices.py",
        "clips": clips,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[done] {len(clips)} voices", flush=True)


if __name__ == "__main__":
    main()
