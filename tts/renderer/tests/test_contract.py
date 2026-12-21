from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path
from typing import get_args

from pydantic import ValidationError

from tts.renderer import contract
from tts.renderer.api import RENDERER_ID
from tts.renderer.contract import SpeechRenderJob

GOLDEN_JOB = Path(__file__).resolve().parents[1] / "fixtures" / "speech-render-job.golden.json"
CONTRACT_FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "speech-contract.v1.json"


def valid_job() -> dict:
    return {
        "protocolVersion": 1,
        "jobId": "job-1",
        "voiceCatalogVersion": "catalog-v1",
        "turns": [
            {
                "turnId": "turn-0",
                "text": "Welcome back.",
                "language": "en",
                "delivery": {"style": "warm", "pace": "slow"},
                "seed": 123,
                "voice": {"kind": "direct", "performer": "nina"},
            },
            {
                "turnId": "turn-1",
                "text": "Hi Nina.",
                "language": "en",
                "delivery": {"style": "wry"},
                "seed": 456,
                "voice": {
                    "kind": "derived",
                    "performer": "nina",
                    "target": "sofia",
                    "reference": {"id": "sofia", "sha256": "a" * 64},
                    "fxChain": "telephone-band",
                    "tau": 0.3,
                },
            },
        ],
        "output": {
            "encoding": "wav",
            "sampleRate": 24000,
            "channels": 1,
            "sampleFormat": "pcm_s16le",
        },
    }


class ContractTests(unittest.TestCase):
    def test_accepts_the_wire_shape_with_camel_case(self) -> None:
        job = SpeechRenderJob.model_validate(valid_job())
        self.assertEqual(job.turns[1].voice.reference.id, "sofia")
        self.assertEqual(job.turns[0].delivery.style, "warm")

    def test_rejects_unknown_fields_duplicate_turns_and_empty_turns(self) -> None:
        payload = valid_job()
        payload["extra"] = True
        with self.assertRaises(ValidationError):
            SpeechRenderJob.model_validate(payload)

        payload = valid_job()
        payload["turns"][1]["turnId"] = "turn-0"
        with self.assertRaisesRegex(ValidationError, "duplicate turn id"):
            SpeechRenderJob.model_validate(payload)

        payload = valid_job()
        payload["turns"] = []
        with self.assertRaises(ValidationError):
            SpeechRenderJob.model_validate(payload)

    def test_rejects_non_canonical_output_and_unknown_style(self) -> None:
        payload = valid_job()
        payload["output"]["sampleRate"] = 48000
        with self.assertRaises(ValidationError):
            SpeechRenderJob.model_validate(payload)

        payload = valid_job()
        payload["turns"][0]["delivery"]["style"] = "neutral"
        with self.assertRaises(ValidationError):
            SpeechRenderJob.model_validate(payload)

    def test_rejects_uncrossed_or_wrong_tau_derived_recipe(self) -> None:
        payload = valid_job()
        payload["turns"][1]["voice"]["target"] = "nina"
        with self.assertRaisesRegex(ValidationError, "performer different"):
            SpeechRenderJob.model_validate(payload)

        payload = valid_job()
        payload["turns"][1]["voice"]["tau"] = 0.5
        with self.assertRaisesRegex(ValidationError, "tau is 0.3|less than or equal"):
            SpeechRenderJob.model_validate(payload)

    def test_accepts_snake_case_for_python_callers(self) -> None:
        payload = valid_job()
        payload["turns"][1]["voice"]["fxChain"] = "guest-room"
        job = SpeechRenderJob.model_validate(copy.deepcopy(payload))
        self.assertEqual(job.protocol_version, 1)
        self.assertEqual(job.turns[1].voice.fx_chain, "guest-room")

    def test_accepts_the_shared_typescript_golden_job(self) -> None:
        job = SpeechRenderJob.model_validate(json.loads(GOLDEN_JOB.read_text(encoding="utf-8")))
        self.assertEqual(job.voice_catalog_version, "golden-catalog-v1")
        self.assertEqual(job.turns[1].voice.kind, "derived")
        self.assertEqual(job.turns[1].voice.fx_chain, "telephone-band")

    def test_the_shared_contract_fixture_matches_every_python_enum(self) -> None:
        fixture = json.loads(CONTRACT_FIXTURE.read_text(encoding="utf-8"))
        self.assertEqual(contract.PROTOCOL_VERSION, fixture["protocolVersion"])
        self.assertEqual(RENDERER_ID, fixture["rendererId"])
        self.assertEqual(list(contract.BASE_VOICE_IDS), fixture["baseVoiceIds"])
        self.assertEqual(list(get_args(contract.BaseVoiceId)), fixture["baseVoiceIds"])
        self.assertEqual(list(contract.TURN_STYLES), fixture["turnStyles"])
        self.assertEqual(list(get_args(contract.TurnStyle)), fixture["turnStyles"])
        self.assertEqual(list(contract.TURN_PACES), fixture["turnPaces"])
        self.assertEqual(list(get_args(contract.TurnPace)), fixture["turnPaces"])
        self.assertEqual(list(contract.FX_CHAINS), fixture["fxChains"])
        self.assertEqual(list(get_args(contract.FxChain)), fixture["fxChains"])
        self.assertEqual(
            contract.SpeechOutput.model_validate(fixture["output"]).model_dump(by_alias=True),
            fixture["output"],
        )


if __name__ == "__main__":
    unittest.main()
