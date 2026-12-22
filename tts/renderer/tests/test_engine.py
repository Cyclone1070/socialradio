from __future__ import annotations

import hashlib
import tempfile
import unittest
import wave
from io import BytesIO
from pathlib import Path

import numpy as np
from pydantic import ValidationError

from tts.renderer import audio
from tts.renderer.contract import SpeechRenderJob
from tts.renderer.engine import (
    ReferenceBank,
    RenderDeadlineExceeded,
    RenderEngine,
    VoiceAssetError,
)


def tone(seconds: float = 0.2) -> np.ndarray:
    samples = int(seconds * audio.SAMPLE_RATE)
    t = np.arange(samples, dtype=np.float32) / audio.SAMPLE_RATE
    return (0.2 * np.sin(2 * np.pi * 440 * t)).astype(np.float32)


class FakeSynth:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def synthesize(self, text: str, *, voice: str, style: str, pace: str | None, seed: int) -> np.ndarray:
        self.calls.append({"text": text, "voice": voice, "style": style, "pace": pace, "seed": seed})
        return tone()



class BatchFakeSynth(FakeSynth):
    def __init__(self) -> None:
        super().__init__()
        self.many_calls: list[list] = []
        self.last_deadline = None

    def synthesize_many(self, turns, *, deadline_at_epoch_ms=None):
        self.many_calls.append(list(turns))
        self.last_deadline = deadline_at_epoch_ms
        return [tone(0.2 + 0.01 * i) for i, _ in enumerate(turns)]


class FakeGuard:
    def __init__(self, rejects: set[str]) -> None:
        self.rejects = rejects
        self.calls: list[str] = []

    def accepts(self, text: str, samples: np.ndarray) -> bool:
        self.calls.append(text)
        return text not in self.rejects

class FakeConverter:
    sample_rate = 16000

    def __init__(self) -> None:
        self.calls: list[dict] = []

    def convert(self, source: np.ndarray, *, reference: np.ndarray, reference_key: str, tau: float) -> np.ndarray:
        self.calls.append({"source": source, "reference": reference, "reference_key": reference_key, "tau": tau})
        return source[: int(len(source) * 16000 / 24000)]


def job_payload(sha: str) -> dict:
    return {
        "protocolVersion": 1,
        "jobId": "job-1",
        "voiceCatalogVersion": "catalog-v1",
        "turns": [
            {
                "turnId": "turn-0",
                "text": "Welcome back.",
                "language": "en",
                "delivery": {"style": "warm"},
                "seed": 7,
                "voice": {"kind": "direct", "performer": "nina"},
            },
            {
                "turnId": "turn-1",
                "text": "Hi Nina.",
                "language": "en",
                "delivery": {"style": "wry", "pace": "slow"},
                "seed": 8,
                "voice": {
                    "kind": "derived",
                    "performer": "sam",
                    "target": "sofia",
                    "reference": {"id": "sofia", "sha256": sha},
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


class EngineTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        directory = Path(self.tmp.name)
        self.reference = audio.wav_bytes(tone())
        path = directory / "sofia.wav"
        path.write_bytes(self.reference)
        self.sha = hashlib.sha256(self.reference).hexdigest()
        self.bank = ReferenceBank(directory)
        self.synth = FakeSynth()
        self.converter = FakeConverter()
        self.engine = RenderEngine(self.synth, self.converter, self.bank)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_direct_turn_uses_only_libra_and_the_canonical_contract(self) -> None:
        job = SpeechRenderJob.model_validate(job_payload(self.sha))
        clips = self.engine.render(job)
        self.assertEqual([clip.turn_id for clip in clips], ["turn-0", "turn-1"])
        self.assertEqual(self.synth.calls[0]["voice"], "nina")
        self.assertEqual(self.synth.calls[0]["style"], "warm")
        self.assertEqual(self.synth.calls[0]["seed"], 7)

        direct = clips[0].audio
        with wave.open(BytesIO(direct), "rb") as wav:
            self.assertEqual(wav.getframerate(), 24000)
            self.assertEqual(wav.getnchannels(), 1)

    def test_derived_turn_plays_the_source_host_then_converts_to_the_target(self) -> None:
        job = SpeechRenderJob.model_validate(job_payload(self.sha))
        clips = self.engine.render(job)
        self.assertEqual(self.synth.calls[1]["voice"], "sam")
        self.assertEqual(self.synth.calls[1]["text"], "Hi Nina.")
        self.assertEqual(len(self.converter.calls), 1)
        call = self.converter.calls[0]
        self.assertEqual(call["reference_key"], self.sha)
        self.assertEqual(call["tau"], 0.3)
        self.assertTrue(np.allclose(call["reference"], audio.read_wav(Path(self.tmp.name) / "sofia.wav")))
        self.assertNotEqual(clips[1].audio, clips[0].audio)

    def test_reference_hash_mismatch_is_refused_before_conversion(self) -> None:
        job = SpeechRenderJob.model_validate(job_payload("0" * 64))
        with self.assertRaisesRegex(VoiceAssetError, "sha256 mismatch"):
            self.engine.render(job)
        self.assertEqual(self.converter.calls, [])
        self.assertEqual(self.synth.calls, [])

    def test_reference_cache_is_keyed_by_id_and_sha(self) -> None:
        self.engine.render(SpeechRenderJob.model_validate(job_payload(self.sha)))
        self.synth.calls.clear()
        self.converter.calls.clear()

        bad = SpeechRenderJob.model_validate(job_payload("0" * 64))
        with self.assertRaisesRegex(VoiceAssetError, "sha256 mismatch"):
            self.engine.render(bad)
        self.assertEqual(self.synth.calls, [])
        self.assertEqual(self.converter.calls, [])

    def test_a_direct_only_job_never_loads_the_converter(self) -> None:
        payload = job_payload(self.sha)
        payload["turns"] = payload["turns"][:1]
        clips = self.engine.render(SpeechRenderJob.model_validate(payload))
        self.assertEqual(len(clips), 1)
        self.assertEqual(self.converter.calls, [])
        self.assertEqual(len(self.synth.calls), 1)

    def test_unknown_fx_chain_is_refused_not_ignored(self) -> None:
        payload = job_payload(self.sha)
        payload["turns"][1]["voice"]["fxChain"] = "mystery"
        with self.assertRaisesRegex(ValidationError, "telephone-band|guest-room"):
            SpeechRenderJob.model_validate(payload)

    def test_multi_turn_job_uses_one_batch_synthesis_call(self) -> None:
        synth = BatchFakeSynth()
        engine = RenderEngine(synth, self.converter, self.bank)
        clips = engine.render(SpeechRenderJob.model_validate(job_payload(self.sha)))
        self.assertEqual(len(clips), 2)
        self.assertEqual(len(synth.many_calls), 1)
        self.assertEqual([t.turn_id for t in synth.many_calls[0]], ["turn-0", "turn-1"])
        self.assertEqual(synth.calls, [])

    def test_batch_call_receives_the_absolute_deadline(self) -> None:
        synth = BatchFakeSynth()
        engine = RenderEngine(synth, self.converter, self.bank)
        payload = job_payload(self.sha)
        payload["deadlineAtEpochMs"] = 4102444800000
        engine.render(SpeechRenderJob.model_validate(payload))
        self.assertEqual(synth.last_deadline, 4102444800000)

    def test_guard_rejects_one_turn_and_retries_only_that_turn_per_turn(self) -> None:
        synth = BatchFakeSynth()
        guard = FakeGuard({"Welcome back."})
        engine = RenderEngine(synth, self.converter, self.bank, guard)
        engine.render(SpeechRenderJob.model_validate(job_payload(self.sha)))
        self.assertEqual(guard.calls, ["Welcome back.", "Hi Nina."])
        self.assertEqual([call["text"] for call in synth.calls], ["Welcome back."])
        self.assertEqual(len(synth.many_calls), 1)

    def test_expired_deadline_stops_before_any_model_call(self) -> None:
        payload = job_payload(self.sha)
        payload["deadlineAtEpochMs"] = 1
        with self.assertRaises(RenderDeadlineExceeded):
            self.engine.render(SpeechRenderJob.model_validate(payload))
        self.assertEqual(self.synth.calls, [])
        self.assertEqual(self.converter.calls, [])

    def test_expired_deadline_blocks_the_batch_path_before_calling_it(self) -> None:
        synth = BatchFakeSynth()
        engine = RenderEngine(synth, self.converter, self.bank)
        payload = job_payload(self.sha)
        payload["deadlineAtEpochMs"] = 1
        with self.assertRaises(RenderDeadlineExceeded):
            engine.render(SpeechRenderJob.model_validate(payload))
        self.assertEqual(synth.many_calls, [])
        self.assertEqual(synth.calls, [])


if __name__ == "__main__":
    unittest.main()