from __future__ import annotations

import io
import unittest
import wave

import numpy as np

from tts.renderer import audio


def tone(samples: int = 2400) -> np.ndarray:
    t = np.arange(samples, dtype=np.float32) / audio.SAMPLE_RATE
    return 0.2 * np.sin(2 * np.pi * 440 * t)


class AudioTests(unittest.TestCase):
    def test_wav_round_trip_is_24khz_mono_pcm16(self) -> None:
        payload = audio.wav_bytes(tone())
        with wave.open(io.BytesIO(payload), "rb") as wav:
            self.assertEqual(wav.getnchannels(), 1)
            self.assertEqual(wav.getframerate(), 24000)
            self.assertEqual(wav.getsampwidth(), 2)
            self.assertEqual(wav.getnframes(), 2400)

    def test_fx_chains_are_finite_same_length_and_changed_audio(self) -> None:
        samples = tone(4800)
        for chain in audio.FX_CHAINS:
            result = audio.apply_fx(chain, samples)
            self.assertEqual(result.shape, samples.shape)
            self.assertTrue(np.isfinite(result).all())
            self.assertAlmostEqual(float(np.max(np.abs(result))), 0.85, places=5)
            self.assertFalse(np.allclose(result, samples))

        with self.assertRaisesRegex(ValueError, "unknown FX"):
            audio.apply_fx("no-such-chain", samples)

    def test_resample_to_24k_keeps_duration(self) -> None:
        source = tone(8000)
        out = audio.resample_to_24k(source, 16000)
        self.assertAlmostEqual(len(out), 12000, delta=2)

    def test_terminal_repair_helper_is_available(self) -> None:
        repaired = audio.repair_terminal_and_fade(tone(4800))
        self.assertEqual(repaired.shape, (4800,))
        self.assertTrue(np.isfinite(repaired).all())

    def test_wav_bytes_rejects_non_finite_audio(self) -> None:
        broken = tone(20)
        broken[0] = np.nan
        with self.assertRaisesRegex(ValueError, "non-finite"):
            audio.wav_bytes(broken)


if __name__ == "__main__":
    unittest.main()
