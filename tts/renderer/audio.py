"""Worker-side audio helpers: canonical WAV, terminal repair and stable guest FX."""
from __future__ import annotations

import io
import math
import wave
from pathlib import Path

import numpy as np
from scipy import signal

SAMPLE_RATE = 24000
CHANNELS = 1

FX_CHAINS = ("telephone-band", "guest-room")


def as_float32(samples: np.ndarray) -> np.ndarray:
    return np.asarray(samples, dtype=np.float32).reshape(-1).copy()


def normalize_peak(samples: np.ndarray, peak: float = 0.85) -> np.ndarray:
    samples = as_float32(samples)
    current = float(np.max(np.abs(samples))) if samples.size else 0.0
    if current <= 1e-8:
        return samples
    return (samples * (peak / current)).astype(np.float32)


def wav_bytes(samples: np.ndarray) -> bytes:
    """Encode canonical 24 kHz mono PCM16 WAV; the worker's only output shape."""
    samples = as_float32(samples)
    if not np.isfinite(samples).all():
        raise ValueError("audio contains non-finite samples")
    pcm = np.round(np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(CHANNELS)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm.tobytes())
    return output.getvalue()


def read_wav(path: str | Path) -> np.ndarray:
    """Read one 16-bit mono 24 kHz reference WAV as float32 samples."""
    with wave.open(str(path), "rb") as wav:
        if wav.getnchannels() != CHANNELS:
            raise ValueError(f"{path}: reference must be mono")
        if wav.getframerate() != SAMPLE_RATE:
            raise ValueError(f"{path}: reference must be {SAMPLE_RATE} Hz")
        if wav.getsampwidth() != 2:
            raise ValueError(f"{path}: reference must be 16-bit PCM")
        raw = wav.readframes(wav.getnframes())
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


def resample_to_24k(samples: np.ndarray, source_rate: int) -> np.ndarray:
    if source_rate == SAMPLE_RATE:
        return as_float32(samples)
    divisor = math.gcd(int(source_rate), SAMPLE_RATE)
    return signal.resample_poly(
        as_float32(samples),
        SAMPLE_RATE // divisor,
        int(source_rate) // divisor,
    ).astype(np.float32)


def repair_terminal_and_fade(samples: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Apply the approved Libra terminal-frame repair, then its terminal fade."""
    from tts.quality.libra_post import finish, remove_terminal_burst

    repaired, _ = remove_terminal_burst(as_float32(samples), sr)
    return finish(repaired, sr)


def telephone_band(samples: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Caller telephone character: 300–3400 Hz band plus gentle compression."""
    sos = signal.butter(4, [300.0, 3400.0], btype="bandpass", fs=sr, output="sos")
    band = signal.sosfiltfilt(sos, as_float32(samples))
    envelope = np.sqrt(
        np.maximum(signal.sosfiltfilt(
            signal.butter(1, 20.0, btype="lowpass", fs=sr, output="sos"),
            band ** 2,
        ), 1e-12)
    )
    threshold = 0.1
    ratio = 3.0
    gain = np.where(
        envelope > threshold,
        (threshold + (envelope - threshold) / ratio) / envelope,
        1.0,
    )
    return normalize_peak(band * gain)


def guest_room(samples: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """Slight room/EQ for guest-side caller identities; no gate or denoiser."""
    high = signal.butter(2, 80.0, btype="highpass", fs=sr, output="sos")
    low = signal.butter(2, 7000.0, btype="lowpass", fs=sr, output="sos")
    y = signal.sosfiltfilt(low, signal.sosfiltfilt(high, as_float32(samples)))
    room = np.zeros(int(sr * 0.05), dtype=np.float32)
    room[0] = 1.0
    for delay_s, gain in ((0.007, 0.18), (0.013, 0.12), (0.021, 0.08), (0.032, 0.05)):
        room[int(round(delay_s * sr))] += gain
    wet = signal.fftconvolve(y, room, mode="full")[: len(y)]
    return normalize_peak(wet)


def apply_fx(chain: str, samples: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    if chain == "telephone-band":
        return telephone_band(samples, sr)
    if chain == "guest-room":
        return guest_room(samples, sr)
    raise ValueError(f"unknown FX chain {chain!r}")
