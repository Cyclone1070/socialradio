from __future__ import annotations

import unittest

from tts.renderer.transcript_guard import (
    word_error_rate,
    words_for_guard,
    transcripts_match,
)


class TranscriptGuardTests(unittest.TestCase):
    def test_spoken_words_drop_stage_tags_and_punctuation(self) -> None:
        self.assertEqual(
            words_for_guard("Hello <laugh> world! [pause] (softly) Again."),
            ["hello", "world", "again"],
        )

    def test_word_error_rate_counts_missing_repeated_and_substituted_words(self) -> None:
        expected = "That is the question that keeps this show on the air"
        self.assertAlmostEqual(
            word_error_rate(
                expected, "That that is the question that keeps this show on the air"
            ),
            1 / 11,
            places=4,
        )
        self.assertAlmostEqual(
            word_error_rate(expected, "That is the question that keeps this show in the air"),
            1 / 11,
            places=4,
        )

    def test_a_repeated_word_is_rejected_by_the_guard_threshold(self) -> None:
        self.assertFalse(
            transcripts_match(
                "That is the question that keeps this show on the air.",
                "That... that is the question that keeps this show on the air.",
            )
        )
        self.assertTrue(
            transcripts_match(
                "That is the question that keeps this show on the air.",
                "That is the question that keeps this show on the air.",
            )
        )

    def test_an_empty_transcript_is_rejected(self) -> None:
        self.assertFalse(transcripts_match("Welcome back.", ""))


if __name__ == "__main__":
    unittest.main()