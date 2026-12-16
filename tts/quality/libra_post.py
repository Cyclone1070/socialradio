"""Libra terminal-frame detection and repair.

Libra-TTS can emit one non-silent final 80 ms frame after a long silent tail.
Use terminal_burst_span() to detect it and remove_terminal_burst() to zero it.
"""

from __future__ import annotations

import numpy as np


def finish(x, sr: int, fade_ms: float = 20.0):
    """Apply the same terminal fade to every clip; no padding and no duration change."""
    x = np.asarray(x, dtype=np.float32).reshape(-1).copy()
    n = min(len(x), int(sr * fade_ms / 1000))
    if n > 1:
        x[-n:] *= (0.5 * (1.0 + np.cos(np.pi * np.arange(n) / n))).astype(np.float32)
    return x


def terminal_burst_span(y, sr: int):
    """Return (start, end) of a short isolated burst at EOF, or None.

    A terminal thump is not necessarily a non-zero last sample. In the Libra
    outputs it can be a 40-100 ms burst separated from speech by a long pause.
    The demo's old endpoint-only check missed exactly that shape.
    """
    y = np.asarray(y, dtype=np.float64).reshape(-1)
    win = int(0.020 * sr)
    hop = int(0.005 * sr)
    if len(y) < win * 2:
        return None
    count = 1 + (len(y) - win) // hop
    idx = np.arange(win)[None, :] + hop * np.arange(count)[:, None]
    rms = np.sqrt(np.mean(y[idx] ** 2, axis=1))
    threshold = max(0.002, 0.02 * float(np.max(rms)))
    active = rms > threshold
    if not active.any():
        return None

    end = int(np.flatnonzero(active)[-1])
    start = end
    while start > 0 and active[start - 1]:
        start -= 1

    quiet_end = start - 1
    while quiet_end >= 0 and not active[quiet_end]:
        quiet_end -= 1
    gap = (start - quiet_end - 1) * hop / sr
    run = (end - start) * hop / sr + win / sr
    tail = len(y) - (end * hop + win)

    if gap >= 0.15 and run <= 0.20 and tail <= 0.020 * sr:
        return start * hop, min(len(y), end * hop + win)
    return None


def remove_terminal_burst(x, sr: int):
    """Zero a detected terminal burst (including anything after it)."""
    y = np.asarray(x, dtype=np.float32).reshape(-1).copy()
    span = terminal_burst_span(y, sr)
    if span is None:
        return y, None
    start, _ = span
    y[start:] = 0.0
    return y, span
