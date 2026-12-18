# Perceptual-hash fixtures

Deterministic synthetic rasters used by `src/content/perceptual-hash.spec.ts`,
`src/story/grouping/perceptual-evidence.spec.ts` and the story-prep integration
test. `landscape.png` is the 480x360 original; the other landscape files are:

- `landscape-recompressed.jpg`: JPEG quality 55 at the same size.
- `landscape-resized.jpg`: downscaled to 240x180, then JPEG quality 72.
- `landscape-cropped.jpg`: 6% border cropped from every side, scaled back to
  480x360, then JPEG quality 70.
- `unrelated.png`: a different geometric scene at 480x360.
- `unsupported.gif` and `unsupported.webp`: the same scene encoded in formats the
  decoder does not claim, used to pin the safe no-fingerprint fallback.

Calibrated 64-bit dHash results against `landscape.png`
(`dhash64-v1:707373ba98f17124`):

| Fixture | Fingerprint | Hamming distance |
|---|---|---|
| `landscape-recompressed.jpg` | `dhash64-v1:707373ba98f17124` | 0 |
| `landscape-resized.jpg` | `dhash64-v1:717273ba98f0716c` | 5 |
| `landscape-cropped.jpg` | `dhash64-v1:717373bb99d07164` | 6 |
| `unrelated.png` | `dhash64-v1:2a5a70b1726cd5ad` | 28 |

The grouping cutoff is 10 bits and the gallery overlap threshold is 0.6
(`GROUPING_CONSTANTS.image`); the fixtures pin both an inside-threshold copy
and an outside-threshold unrelated scene.
