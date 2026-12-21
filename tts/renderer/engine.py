"""The worker's compute path: one validated job in, canonical per-turn WAV out.

Model loading is lazy and lives only in this process. The engine never looks at
channel, story, script or casting state.
"""
from __future__ import annotations

import hashlib
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from . import audio
from .contract import (
    DerivedVoice,
    DirectVoice,
    SpeechRenderJob,
    SpeechTurnPlan,
    VoiceReference,
)

SAMPLE_RATE = 24000
OPENVOICE_SAMPLE_RATE = 22050
REFERENCE_DIR = Path(__file__).resolve().parent.parent / "derived" / "references"


@dataclass(frozen=True)
class RenderedClip:
    turn_id: str
    audio: bytes


class LibraSynthesizer(Protocol):
    def synthesize(
        self,
        text: str,
        *,
        voice: str,
        style: str,
        pace: str | None,
        seed: int,
    ) -> np.ndarray: ...


class VoiceConverter(Protocol):
    sample_rate: int

    def convert(
        self,
        source: np.ndarray,
        *,
        reference: np.ndarray,
        reference_key: str,
        tau: float,
    ) -> np.ndarray: ...


class ReferenceBank:
    """Loads the pinned, acted base-8 target references and verifies their hash."""

    def __init__(self, directory: Path = REFERENCE_DIR) -> None:
        self.directory = directory
        self._cache: dict[str, np.ndarray] = {}

    def get(self, reference: VoiceReference) -> np.ndarray:
        if reference.id in self._cache:
            return self._cache[reference.id]
        directory = self.directory.resolve()
        path = (directory / f"{reference.id}.wav").resolve()
        if path.parent != directory:
            raise ValueError(f"reference id {reference.id!r} escapes the reference directory")
        raw = path.read_bytes()
        actual = hashlib.sha256(raw).hexdigest()
        if actual != reference.sha256:
            raise ValueError(
                f"reference {reference.id!r} sha256 mismatch: expected "
                f"{reference.sha256}, got {actual}"
            )
        samples = audio.read_wav(path)
        self._cache[reference.id] = samples
        return samples


class LibraBackend:
    """Lazy wrapper around the pinned Libra-TTS 0.1.1 CUDA model."""

    def __init__(self) -> None:
        self._model = None

    def _load(self):
        if self._model is None:
            from libra_tts import LibraTTS

            self._model = LibraTTS(backend="cuda", batch_size=16)
        return self._model

    def synthesize(
        self,
        text: str,
        *,
        voice: str,
        style: str,
        pace: str | None,
        seed: int,
    ) -> np.ndarray:
        model = self._load()
        kwargs = {"voice": voice, "lang": "en", "style": style, "seed": seed}
        if pace is not None:
            kwargs["pace"] = pace
        return np.asarray(model.synthesize(text, **kwargs), dtype=np.float32)


class OpenVoiceBackend:
    """Lazy OpenVoice V2 tone-colour converter, watermark disabled, tau 0.3."""

    sample_rate = OPENVOICE_SAMPLE_RATE
    root = Path("/opt/OpenVoice")

    def __init__(self) -> None:
        self._converter = None
        self._target_embeddings: dict[str, object] = {}

    def _load(self):
        if self._converter is None:
            import sys

            sys.path.insert(0, str(self.root))
            from openvoice.api import ToneColorConverter

            ckpt = self.root / "checkpoints_v2" / "converter"
            converter = ToneColorConverter(
                str(ckpt / "config.json"), device="cuda"
            )
            converter.watermark_model = None
            converter.load_ckpt(str(ckpt / "checkpoint.pth"))
            self._converter = converter
        return self._converter

    def _extract_se(self, converter, wav_path: Path):
        return converter.extract_se(str(wav_path))

    def convert(
        self,
        source: np.ndarray,
        *,
        reference: np.ndarray,
        reference_key: str,
        tau: float,
    ) -> np.ndarray:
        converter = self._load()
        import soundfile as sf

        with tempfile.TemporaryDirectory(prefix="voice-render-") as tmp:
            source_path = Path(tmp) / "source.wav"
            sf.write(str(source_path), audio.as_float32(source), SAMPLE_RATE)
            src_se = self._extract_se(converter, source_path)
            tgt_se = self._target_embeddings.get(reference_key)
            if tgt_se is None:
                reference_path = Path(tmp) / "reference.wav"
                sf.write(
                    str(reference_path),
                    audio.as_float32(reference),
                    SAMPLE_RATE,
                )
                tgt_se = self._extract_se(converter, reference_path)
                self._target_embeddings[reference_key] = tgt_se
            converted = converter.convert(
                audio_src_path=str(source_path),
                src_se=src_se,
                tgt_se=tgt_se,
                output_path=None,
                tau=tau,
                message="late-line-derived",
            )
        return np.asarray(converted, dtype=np.float32)


class RenderEngine:
    def __init__(
        self,
        synthesizer: LibraSynthesizer | None = None,
        converter: VoiceConverter | None = None,
        references: ReferenceBank | None = None,
    ) -> None:
        self.synthesizer = synthesizer or LibraBackend()
        self.converter = converter or OpenVoiceBackend()
        self.references = references or ReferenceBank()

    def _synthesize(self, turn: SpeechTurnPlan) -> np.ndarray:
        voice = turn.voice
        return audio.repair_terminal_and_fade(
            self.synthesizer.synthesize(
                turn.text,
                voice=voice.performer,
                style=turn.delivery.style,
                pace=turn.delivery.pace,
                seed=turn.seed,
            )
        )

    def render(self, job: SpeechRenderJob) -> list[RenderedClip]:
        clips: list[RenderedClip] = []
        for turn in job.turns:
            voice = turn.voice
            samples = self._synthesize(turn)
            if isinstance(voice, DerivedVoice):
                reference = self.references.get(voice.reference)
                converted = self.converter.convert(
                    samples,
                    reference=reference,
                    reference_key=voice.reference.sha256,
                    tau=voice.tau,
                )
                converted = audio.resample_to_24k(
                    converted, self.converter.sample_rate
                )
                samples = audio.apply_fx(voice.fx_chain, converted)
            elif not isinstance(voice, DirectVoice):
                raise ValueError(f"unsupported voice recipe {voice!r}")
            clips.append(RenderedClip(turn.turn_id, audio.wav_bytes(samples)))
        return clips
