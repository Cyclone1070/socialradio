"""The worker's compute path: one validated job in, canonical per-turn WAV out.

Model loading is lazy and lives only in this process. The engine never looks at
channel, story, script or casting state.
"""
from __future__ import annotations

import hashlib
import json
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol, Sequence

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
LIBRA_TURN_BATCH_SIZE = 64
REFERENCE_DIR = Path(__file__).resolve().parent.parent / "derived" / "references"


@dataclass(frozen=True)
class RenderedClip:
    turn_id: str
    audio: bytes


class VoiceAssetError(RuntimeError):
    """A bundled reference is missing or disagrees with the pinned hash."""


class RenderDeadlineExceeded(RuntimeError):
    """The caller's absolute render budget ran out before this turn started."""


class BatchLibraSynthesizer(Protocol):
    def synthesize_many(
        self,
        turns: Sequence[SpeechTurnPlan],
        *,
        deadline_at_epoch_ms: int | None = None,
    ) -> list[np.ndarray]: ...


class TranscriptGuard(Protocol):
    def accepts(self, text: str, samples: np.ndarray) -> bool: ...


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
        self._cache: dict[tuple[str, str], np.ndarray] = {}

    def get(self, reference: VoiceReference) -> np.ndarray:
        key = (reference.id, reference.sha256)
        if key in self._cache:
            return self._cache[key]
        directory = self.directory.resolve()
        path = (directory / f"{reference.id}.wav").resolve()
        if path.parent != directory:
            raise VoiceAssetError(f"reference id {reference.id!r} escapes the reference directory")
        try:
            raw = path.read_bytes()
        except FileNotFoundError as error:
            raise VoiceAssetError(f"reference {reference.id!r} is missing") from error
        actual = hashlib.sha256(raw).hexdigest()
        if actual != reference.sha256:
            raise VoiceAssetError(
                f"reference {reference.id!r} sha256 mismatch: expected "
                f"{reference.sha256}, got {actual}"
            )
        samples = audio.read_wav(path)
        self._cache[key] = samples
        return samples


class LibraBackend:
    """Lazy wrapper around the pinned Libra-TTS 0.1.1 CUDA model."""

    def __init__(self) -> None:
        self._model = None
        self.load_seconds = 0.0

    def _load(self):
        if self._model is None:
            started = time.perf_counter()
            from libra_tts import LibraTTS

            self._model = LibraTTS(backend="cuda", batch_size=LIBRA_TURN_BATCH_SIZE)
            self.load_seconds += time.perf_counter() - started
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

    def synthesize_many(
        self,
        turns: Sequence[SpeechTurnPlan],
        *,
        deadline_at_epoch_ms: int | None = None,
    ) -> list[np.ndarray]:
        """Batch up to 64 utterance prompts across turns, preserving each recipe.

        This is the same prompt/seed/estimate computation as LibraTTS.synthesize,
        but the prompt list spans the turns in one job. Each decoded turn is cut
        with the same end_run_on and 0.3 s gap as the single-turn API.
        """
        model = self._load()
        from libra_tts.api import end_run_on
        from libra_tts.prompt import build_prompt

        cfg = model.cfg
        plans: list[dict] = []
        queue: list[tuple[int, object, int, int]] = []
        for turn_index, turn in enumerate(turns):
            instruction = cfg.style_text(
                turn.delivery.style, turn.delivery.pace
            )
            style_ids = (
                model.tok.encode_style(instruction) if instruction else None
            )
            utterances = list(model.front.utterances(turn.text, "en"))
            prompts = [
                build_prompt(
                    cfg,
                    model.front.encode(utterance, "en"),
                    turn.voice.performer,
                    "en",
                    style_ids,
                )
                for utterance in utterances
            ]
            est = [
                len(utterance)
                / cfg.language("en")["chars_per_second"]
                * cfg.frame_rate
                for utterance in utterances
            ]
            caps = [min(cfg.max_frames, int(estimate * 2.5) + 75) for estimate in est]
            seeds = [
                (turn.seed * 1000003 + 7919 * index) & 0x7FFFFFFF
                for index in range(len(utterances))
            ]
            plans.append({"est": est, "codes": []})
            for prompt, seed, cap in zip(prompts, seeds, caps):
                queue.append((turn_index, prompt, seed, cap))

        for start in range(0, len(queue), LIBRA_TURN_BATCH_SIZE):
            if (
                deadline_at_epoch_ms is not None
                and int(time.time() * 1000) >= deadline_at_epoch_ms
            ):
                raise RenderDeadlineExceeded(
                    "render deadline exceeded before the next Libra batch"
                )
            chunk = queue[start : start + LIBRA_TURN_BATCH_SIZE]
            generated = model.backend.generate(
                [item[1] for item in chunk],
                [item[2] for item in chunk],
                [item[3] for item in chunk],
                cfg.sampling,
            )
            if len(generated) != len(chunk):
                raise ValueError("Libra returned the wrong batch prompt count")
            for (turn_index, _, _, _), code in zip(chunk, generated):
                plans[turn_index]["codes"].append(code)

        pause = np.zeros(int(0.3 * model.sample_rate), np.float32)
        result: list[np.ndarray] = []
        for plan in plans:
            if not plan["est"]:
                result.append(np.zeros(0, np.float32))
                continue
            pieces: list[np.ndarray] = []
            for estimate, code in zip(plan["est"], plan["codes"]):
                pieces.append(
                    end_run_on(
                        model.backend.decode(code),
                        estimate,
                        model.sample_rate,
                        cfg.frame_rate,
                    )
                )
                pieces.append(pause)
            result.append(np.concatenate(pieces[:-1]).astype(np.float32))
        return result


class OpenVoiceBackend:
    """Lazy OpenVoice V2 tone-colour converter, watermark disabled, tau 0.3."""

    sample_rate = OPENVOICE_SAMPLE_RATE
    root = Path("/opt/OpenVoice")

    def __init__(self) -> None:
        self._converter = None
        self._target_embeddings: dict[str, object] = {}
        self.load_seconds = 0.0
        self.se_seconds = 0.0
        self.voice_convert_seconds = 0.0

    def _load(self):
        if self._converter is None:
            started = time.perf_counter()
            import sys

            sys.path.insert(0, str(self.root))
            from openvoice.api import OpenVoiceBaseClass, ToneColorConverter

            ckpt = self.root / "checkpoints_v2" / "converter"
            class NoWatermarkToneColorConverter(ToneColorConverter):
                # The upstream constructor always loads and moves the watermark
                # model, then callers set it to None. Skip that startup work
                # instead: our locked output has no watermark.
                def __init__(self, config_path: str, device: str = "cuda") -> None:
                    OpenVoiceBaseClass.__init__(self, config_path, device=device)
                    self.watermark_model = None
                    self.version = getattr(self.hps, "_version_", "v1")

            converter = NoWatermarkToneColorConverter(
                str(ckpt / "config.json"), device="cuda"
            )
            converter.load_ckpt(str(ckpt / "checkpoint.pth"))
            self._converter = converter
            self.load_seconds += time.perf_counter() - started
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
            started = time.perf_counter()
            src_se = self._extract_se(converter, source_path)
            self.se_seconds += time.perf_counter() - started
            tgt_se = self._target_embeddings.get(reference_key)
            if tgt_se is None:
                reference_path = Path(tmp) / "reference.wav"
                sf.write(
                    str(reference_path),
                    audio.as_float32(reference),
                    SAMPLE_RATE,
                )
                started = time.perf_counter()
                tgt_se = self._extract_se(converter, reference_path)
                self.se_seconds += time.perf_counter() - started
                self._target_embeddings[reference_key] = tgt_se
            started = time.perf_counter()
            converted = converter.convert(
                audio_src_path=str(source_path),
                src_se=src_se,
                tgt_se=tgt_se,
                output_path=None,
                tau=tau,
                message="late-line-derived",
            )
            self.voice_convert_seconds += time.perf_counter() - started
        return np.asarray(converted, dtype=np.float32)


class RenderEngine:
    def __init__(
        self,
        synthesizer: LibraSynthesizer | None = None,
        converter: VoiceConverter | None = None,
        references: ReferenceBank | None = None,
        transcript_guard: TranscriptGuard | None = None,
    ) -> None:
        self.synthesizer = synthesizer or LibraBackend()
        self.converter = converter or OpenVoiceBackend()
        self.references = references or ReferenceBank()
        self.transcript_guard = transcript_guard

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
        render_started = time.perf_counter()
        reference_started = render_started

        # Resolve every reference before paying for the first model call: a
        # missing file or stale hash is a cheap deterministic asset failure.
        references: dict[int, np.ndarray] = {}
        for index, turn in enumerate(job.turns):
            if isinstance(turn.voice, DerivedVoice):
                references[index] = self.references.get(turn.voice.reference)
        reference_seconds = time.perf_counter() - reference_started

        synth_started = time.perf_counter()
        samples_by_turn: list[np.ndarray] = []
        batch_call = getattr(self.synthesizer, "synthesize_many", None)
        if callable(batch_call):
            if (
                job.deadline_at_epoch_ms is not None
                and int(time.time() * 1000) >= job.deadline_at_epoch_ms
            ):
                raise RenderDeadlineExceeded("render deadline exceeded before the batch")
            raw_samples = batch_call(
                job.turns, deadline_at_epoch_ms=job.deadline_at_epoch_ms
            )
            if len(raw_samples) != len(job.turns):
                raise ValueError("batch synthesizer returned the wrong turn count")
            samples_by_turn = [
                audio.repair_terminal_and_fade(samples) for samples in raw_samples
            ]
        else:
            for index, turn in enumerate(job.turns):
                if (
                    job.deadline_at_epoch_ms is not None
                    and int(time.time() * 1000) >= job.deadline_at_epoch_ms
                ):
                    raise RenderDeadlineExceeded(
                        f"render deadline exceeded before {turn.turn_id}"
                    )
                samples_by_turn.append(self._synthesize(turn))
        synthesize_seconds = time.perf_counter() - synth_started

        guard_checks = 0
        guard_retries = 0
        guard_seconds = 0.0
        guard_fallback_seconds = 0.0
        if (
            callable(batch_call)
            and self.transcript_guard is not None
            and len(job.turns) > 1
        ):
            for index, turn in enumerate(job.turns):
                guard_started = time.perf_counter()
                accepted = self.transcript_guard.accepts(
                    turn.text, samples_by_turn[index]
                )
                guard_seconds += time.perf_counter() - guard_started
                guard_checks += 1
                if accepted:
                    continue
                guard_retries += 1
                fallback_started = time.perf_counter()
                samples_by_turn[index] = self._synthesize(turn)
                fallback_seconds = time.perf_counter() - fallback_started
                guard_fallback_seconds += fallback_seconds
                synthesize_seconds += fallback_seconds

        clips: list[RenderedClip] = []
        convert_seconds = 0.0
        resample_seconds = 0.0
        fx_seconds = 0.0
        encode_seconds = 0.0
        for index, turn in enumerate(job.turns):
            if (
                job.deadline_at_epoch_ms is not None
                and int(time.time() * 1000) >= job.deadline_at_epoch_ms
            ):
                raise RenderDeadlineExceeded(
                    f"render deadline exceeded before {turn.turn_id}"
                )
            voice = turn.voice
            samples = samples_by_turn[index]
            if isinstance(voice, DerivedVoice):
                convert_started = time.perf_counter()
                converted = self.converter.convert(
                    samples,
                    reference=references[index],
                    reference_key=voice.reference.sha256,
                    tau=voice.tau,
                )
                convert_seconds += time.perf_counter() - convert_started
                resample_started = time.perf_counter()
                converted = audio.resample_to_24k(
                    converted, self.converter.sample_rate
                )
                resample_seconds += time.perf_counter() - resample_started
                fx_started = time.perf_counter()
                samples = audio.apply_fx(voice.fx_chain, converted)
                fx_seconds += time.perf_counter() - fx_started
            elif not isinstance(voice, DirectVoice):
                raise ValueError(f"unsupported voice recipe {voice!r}")
            encode_started = time.perf_counter()
            clip_audio = audio.wav_bytes(samples)
            encode_seconds += time.perf_counter() - encode_started
            clips.append(RenderedClip(turn.turn_id, clip_audio))

        total_seconds = time.perf_counter() - render_started
        print(
            "render_timing "
            + json.dumps(
                {
                    "jobId": job.job_id,
                    "turns": len(job.turns),
                    "derivedTurns": sum(
                        isinstance(turn.voice, DerivedVoice) for turn in job.turns
                    ),
                    "audioSeconds": round(
                        sum(len(clip.audio) - 44 for clip in clips) / 2 / SAMPLE_RATE, 3
                    ),
                    "totalMs": round(total_seconds * 1000),
                    "referenceMs": round(reference_seconds * 1000),
                    "libraMs": round(synthesize_seconds * 1000),
                    "openVoiceMs": round(convert_seconds * 1000),
                    "seMs": round(getattr(self.converter, "se_seconds", 0.0) * 1000),
                    "voiceConvertMs": round(
                        getattr(self.converter, "voice_convert_seconds", 0.0) * 1000
                    ),
                    "resampleMs": round(resample_seconds * 1000),
                    "fxMs": round(fx_seconds * 1000),
                    "encodeMs": round(encode_seconds * 1000),
                    "libraLoadMs": round(getattr(self.synthesizer, "load_seconds", 0.0) * 1000),
                    "openVoiceLoadMs": round(getattr(self.converter, "load_seconds", 0.0) * 1000),
                    "batchUsed": callable(batch_call),
                    "guardChecks": guard_checks,
                    "guardRetries": guard_retries,
                    "guardMs": round(guard_seconds * 1000),
                    "guardFallbackMs": round(guard_fallback_seconds * 1000),
                },
                separators=(",", ":"),
            ),
            flush=True,
        )
        return clips