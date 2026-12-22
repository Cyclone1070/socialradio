"""Cheap text guard for batched Libra takes; not a replacement for the quality gate."""
from __future__ import annotations

import re
from collections.abc import Sequence

import numpy as np

# Fails a clip whose transcript loses, repeats, or changes enough words. The
# approved gate only warns at a 0.091 WER; this guard deliberately catches that.
MAX_WER = 0.05

_ANGLE_TAG = re.compile(r"<[^<>\r\n]*>")
_SQUARE = re.compile(r"\[.*?\]")
_PAREN = re.compile(r"\(.*?\)")
_PUNCTUATION = re.compile(r"[^a-z0-9' ]+")


def words_for_guard(text: str) -> list[str]:
    """Words a listener should hear: no inline tags, asides or punctuation."""
    text = _ANGLE_TAG.sub(" ", text)
    text = _SQUARE.sub(" ", text)
    text = _PAREN.sub(" ", text)
    text = text.lower().replace("’", "'").replace("‘", "'")
    text = _PUNCTUATION.sub(" ", text)
    return text.split()


def _edit_distance(reference: Sequence[str], hypothesis: Sequence[str]) -> int:
    previous = list(range(len(hypothesis) + 1))
    for i, ref_word in enumerate(reference, start=1):
        current = [i]
        for j, hyp_word in enumerate(hypothesis, start=1):
            current.append(
                min(
                    previous[j] + 1,
                    current[j - 1] + 1,
                    previous[j - 1] + (ref_word != hyp_word),
                )
            )
        previous = current
    return previous[-1]


def word_error_rate(reference: str, hypothesis: str) -> float:
    expected = words_for_guard(reference)
    heard = words_for_guard(hypothesis)
    if not expected:
        return 0.0 if not heard else 1.0
    return _edit_distance(expected, heard) / len(expected)


def transcripts_match(
    expected: str, transcript: str, max_wer: float = MAX_WER
) -> bool:
    if not words_for_guard(transcript):
        return False
    return word_error_rate(expected, transcript) <= max_wer


class WhisperTranscriptGuard:
    """Lazy faster-whisper small.en check of the batch take against its script.

    The gate model is used deliberately. The batch output is accepted only when
    its word error rate against the script is at most MAX_WER; the engine then
    re-renders only a rejected turn at batch size 1 and accepts that fallback.
    """

    def __init__(self, max_wer: float = MAX_WER) -> None:
        self.max_wer = max_wer
        self._model = None

    def _load(self):
        if self._model is None:
            from faster_whisper import WhisperModel

            self._model = WhisperModel(
                "small.en", device="cuda", compute_type="float16"
            )
        return self._model

    def accepts(self, text: str, samples: np.ndarray) -> bool:
        if samples.size == 0:
            return False
        from scipy.signal import resample_poly

        wave = np.asarray(samples, dtype=np.float32)
        if wave.ndim > 1:
            wave = wave.mean(axis=1)
        # Worker audio is 24 kHz; Whisper expects 16 kHz float32.
        audio_16k = resample_poly(wave, 2, 3).astype(np.float32)
        segments, _ = self._load().transcribe(
            audio_16k,
            language="en",
            beam_size=5,
            vad_filter=False,
            condition_on_previous_text=False,
        )
        transcript = " ".join(segment.text.strip() for segment in segments).strip()
        return transcripts_match(text, transcript, self.max_wer)
