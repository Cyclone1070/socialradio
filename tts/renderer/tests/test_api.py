from __future__ import annotations

import json
import unittest
from email.parser import BytesParser
from email.policy import default

import numpy as np
from fastapi.testclient import TestClient

from tts.renderer.api import MAX_REQUEST_BYTES, RENDERER_ID, create_api
from tts.renderer.engine import RenderDeadlineExceeded, RenderedClip, VoiceAssetError


def wav_bytes(seconds: float = 0.05) -> bytes:
    from tts.renderer import audio

    samples = int(seconds * audio.SAMPLE_RATE)
    return audio.wav_bytes(np.zeros(samples, dtype=np.float32))


def payload() -> dict:
    return {
        "protocolVersion": 1,
        "jobId": "job-api-1",
        "voiceCatalogVersion": "catalog-v1",
        "turns": [
            {
                "turnId": "turn-0",
                "text": "Hello.",
                "language": "en",
                "delivery": {"style": "warm"},
                "seed": 1,
                "voice": {"kind": "direct", "performer": "nina"},
            }
        ],
        "output": {
            "encoding": "wav",
            "sampleRate": 24000,
            "channels": 1,
            "sampleFormat": "pcm_s16le",
        },
    }


class FakeEngine:
    def __init__(self) -> None:
        self.calls = 0

    def render(self, job):
        self.calls += 1
        return [RenderedClip(turn.turn_id, wav_bytes()) for turn in job.turns]


class AssetFailEngine:
    def render(self, job):
        raise VoiceAssetError("reference 'sofia' sha256 mismatch")


class DeadlineFailEngine:
    def render(self, job):
        raise RenderDeadlineExceeded("render deadline exceeded before turn-0")


def parts_of(response):
    content_type = response.headers["content-type"]
    message = BytesParser(policy=default).parsebytes(
        b"Content-Type: " + content_type.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n" + response.content
    )
    return list(message.iter_parts())


class ApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = FakeEngine()
        self.client = TestClient(create_api(self.engine, token="secret"))

    def test_health_is_unauthenticated_but_render_requires_bearer(self) -> None:
        self.assertEqual(self.client.get("/health").status_code, 200)
        self.assertEqual(self.client.post("/v1/render", json=payload()).status_code, 401)
        denied = self.client.post(
            "/v1/render",
            json=payload(),
            headers={"authorization": "Bearer wrong"},
        )
        self.assertEqual(denied.status_code, 401)
        self.assertEqual(self.engine.calls, 0)

    def test_valid_job_returns_multipart_manifest_and_clip_parts(self) -> None:
        response = self.client.post(
            "/v1/render",
            json=payload(),
            headers={"authorization": "Bearer secret"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("multipart/form-data; boundary="))
        parts = parts_of(response)
        self.assertEqual([part.get_param("name", header="content-disposition") for part in parts], ["manifest", "clip-0"])
        manifest = json.loads(parts[0].get_payload(decode=True))
        self.assertEqual(manifest["jobId"], "job-api-1")
        self.assertEqual(manifest["rendererId"], RENDERER_ID)
        self.assertEqual(manifest["clips"], [{"turnId": "turn-0", "part": "clip-0"}])
        self.assertTrue(parts[1].get_payload(decode=True).startswith(b"RIFF"))
        self.assertEqual(self.engine.calls, 1)

    def test_invalid_json_strict_job_shape_is_400_and_never_calls_the_engine(self) -> None:
        response = self.client.post(
            "/v1/render",
            content=b"not json",
            headers={"authorization": "Bearer secret", "content-type": "application/json"},
        )
        self.assertEqual(response.status_code, 400)

        bad = payload()
        bad["extra"] = True
        response = self.client.post(
            "/v1/render",
            json=bad,
            headers={"authorization": "Bearer secret"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.engine.calls, 0)

    def test_unconfigured_token_refuses_every_render(self) -> None:
        client = TestClient(create_api(self.engine, token=""))
        response = client.post(
            "/v1/render",
            json=payload(),
            headers={"authorization": "Bearer "},
        )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(self.engine.calls, 0)

    def test_same_job_retry_hits_cache_and_changed_content_does_not(self) -> None:
        headers = {"authorization": "Bearer secret"}
        first = self.client.post("/v1/render", json=payload(), headers=headers)
        retry = self.client.post("/v1/render", json=payload(), headers=headers)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(retry.status_code, 200)
        self.assertEqual(self.engine.calls, 1)

        changed = payload()
        changed["turns"][0]["text"] = "Different words."
        different = self.client.post("/v1/render", json=changed, headers=headers)
        self.assertEqual(different.status_code, 200)
        self.assertEqual(self.engine.calls, 2)

    def test_voice_asset_failure_is_non_retryable_409_without_internal_detail(self) -> None:
        client = TestClient(create_api(AssetFailEngine(), token="secret"))
        response = client.post(
            "/v1/render",
            json=payload(),
            headers={"authorization": "Bearer secret"},
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "voice_asset_error")
        self.assertNotIn("sha256", response.text)

    def test_render_deadline_is_a_504_with_a_stable_code(self) -> None:
        client = TestClient(create_api(DeadlineFailEngine(), token="secret"))
        response = client.post(
            "/v1/render",
            json=payload(),
            headers={"authorization": "Bearer secret"},
        )
        self.assertEqual(response.status_code, 504)
        self.assertEqual(response.json()["code"], "render_deadline_exceeded")

    def test_an_oversize_body_is_413_before_the_engine_runs(self) -> None:
        response = self.client.post(
            "/v1/render",
            content=b"{" + b" " * MAX_REQUEST_BYTES,
            headers={"authorization": "Bearer secret", "content-type": "application/json"},
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(self.engine.calls, 0)


if __name__ == "__main__":
    unittest.main()
