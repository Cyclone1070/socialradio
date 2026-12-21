#!/usr/bin/env python3
"""Build voice-service/catalog/voice-catalog.json from the audited derived manifest.

    uv run python tts/renderer/build_voice_catalog.py

The manifest owns the provenance (generation parameters, clip hashes, family
and rotation order). The voice catalog is the small immutable view that
voice-service loads at startup. The content hash is its version, so changing a
recipe or a reference hash changes the version and therefore the job id.

This script is deliberately offline. It does not call a model.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = ROOT / "tts" / "derived" / "manifest.json"
DEFAULT_CATALOG = ROOT / "voice-service" / "catalog" / "voice-catalog.json"


def canonical_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def duration_seconds(path: Path) -> float:
    with wave.open(str(path), "rb") as wav:
        return wav.getnframes() / wav.getframerate()


def build_catalog(manifest_path: Path) -> dict:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    references = manifest["references"]
    if len(references) != 8:
        raise ValueError("expected exactly eight base-8 target references")
    targets = [item["target"] for item in references]
    if len(set(targets)) != 8 or set(targets) != set(manifest["baseVoices"]):
        raise ValueError("references must cover the eight base voices exactly once")

    reference_by_id: dict[str, dict] = {}
    for item in references:
        path = ROOT / item["path"]
        actual = hashlib.sha256(path.read_bytes()).hexdigest()
        if actual != item["sha256"]:
            raise ValueError(f"reference {item['id']} hash disagrees with the file")
        seconds = duration_seconds(path)
        if not 10.0 <= seconds <= 20.0:
            raise ValueError(f"reference {item['id']} is {seconds:.2f}s, not 10-20s")
        reference_by_id[item["id"]] = item

    voices = manifest["voices"]
    if len(voices) != 24 or len({v["id"] for v in voices}) != 24:
        raise ValueError("the derived pool must have exactly 24 distinct voice ids")
    by_id = {v["id"]: v for v in voices}
    if set(manifest["rotationOrder"]) != set(by_id) or len(manifest["rotationOrder"]) != 24:
        raise ValueError("rotationOrder must list all 24 voice ids exactly once")

    built_voices: list[dict] = []
    if set(manifest["hosts"]) != {"Nina", "Sam", "Bob"}:
        raise ValueError("hosts must be the three script-owned fixed hosts")
    for script_speaker, voice_id in manifest["hosts"].items():
        if voice_id not in manifest["baseVoices"]:
            raise ValueError(f"host {script_speaker} must name a base voice")
        built_voices.append(
            {
                "id": voice_id,
                "recipe": {"kind": "direct", "performer": voice_id},
            }
        )

    seen_recipes: set[str] = set()
    for voice in voices:
        reference = reference_by_id[voice["referenceId"]]
        if reference["target"] != voice["target"]:
            raise ValueError(f"voice {voice['id']} targets the wrong reference")
        if voice["performer"] == voice["target"]:
            raise ValueError(f"voice {voice['id']} does not cross bases")
        recipe = {
            "kind": "derived",
            "performer": voice["performer"],
            "target": voice["target"],
            "reference": {"id": reference["id"], "sha256": reference["sha256"]},
            "fxChain": voice["fxChain"],
            "tau": 0.3,
        }
        signature = canonical_json(recipe)
        if signature in seen_recipes:
            raise ValueError(f"voice {voice['id']} repeats another recipe")
        seen_recipes.add(signature)
        built_voices.append(
            {
                "id": voice["id"],
                "recipe": recipe,
                "defaultDelivery": voice["defaultDelivery"],
            }
        )

    assignments = {
        speaker: {"kind": "fixed", "voiceId": voice_id}
        for speaker, voice_id in manifest["hosts"].items()
    }
    assignments["Caller"] = {"kind": "rotating", "pool": manifest["rotationOrder"]}

    body = {"assignments": assignments, "voices": built_voices}
    version = "sha256:" + hashlib.sha256(canonical_json(body).encode()).hexdigest()
    catalog = {"version": version, "assignments": assignments, "voices": built_voices}
    return catalog


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--out", type=Path, default=DEFAULT_CATALOG)
    args = parser.parse_args()
    catalog = build_catalog(args.manifest)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {args.out} ({len(catalog['voices'])} voices, {catalog['version']})")


if __name__ == "__main__":
    main()
