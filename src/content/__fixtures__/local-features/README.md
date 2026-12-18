# Local-feature fixtures

Deterministic synthetic rasters used by `src/content/local-features.spec.ts`,
`src/content/local-feature-matching.spec.ts`,
`src/story/grouping/local-feature-evidence.spec.ts`,
`src/story/story-prep.service.spec.ts` and the capture extraction tests.
They are committed bytes generated once with Pillow (RGB, no external source
images), not generated during tests.

| Fixture | Size | Purpose |
|---|---|---|
| `scene.png` | 800x600 | detailed synthetic market scene (base) |
| `scene-rotated.png` | 980x882 | base rotated 25 degrees, bicubic on white |
| `scene-cropped.jpg` | 448x336 | heavy 56% x 56% crop of base, JPEG quality 88 |
| `scene-cropped-rotated.jpg` | 530x458 | same heavy crop rotated -18 degrees, JPEG quality 82 |
| `unrelated.png` | 800x600 | distinct synthetic museum-gallery scene |
| `low-texture.png` | 800x600 | smooth gradient with soft blurred blobs (no ORB keypoints) |
| `noise-a.png` | 480x360 | seeded random RGB noise |
| `noise-b.png` | 480x360 | independent seeded random RGB noise |

The OCR fixture `../ocr/blank.png` is reused for the blank-raster case.

Extraction is OpenCV.js ORB (500 requested features, scale factor 1.2, 8
levels, Harris score, patch 31, fast threshold 20), capped to 500 stored
features with coordinates rounded to two decimals and canonical (y, x,
descriptor) ordering. Descriptor bytes are 32-byte ORB rows (256 bits); no raw
pixels are persisted. Matching uses a 0.75 ratio test in both directions,
one-to-one greedy candidates, deterministic similarity (rotation + uniform
scale + translation) verification at 3 px tolerance and a 12-inlier floor
(`GROUPING_CONSTANTS.image`).

Calibrated committed-fixture results from the actual extractor/matcher
(version `orb256-v1`, grouping `v4`):

| Fixture | Extracted features | Match vs `scene.png` (inliers / candidates / score) |
|---|---|---|
| `scene.png` | 500 | self: 496 / 496 / 0.992 |
| `scene-rotated.png` | 500 | 189 / 211 / 0.378 |
| `scene-cropped.jpg` | 500 | 163 / 176 / 0.326 |
| `scene-cropped-rotated.jpg` | 500 | 118 / 134 / 0.236 |
| `unrelated.png` | 500 | no evidence (max verified inliers < 12) |
| `low-texture.png` | none | no evidence (extraction returns null) |
| `noise-a.png` | 473 | no evidence |
| `noise-b.png` | 478 | no evidence (also no match vs `noise-a.png`) |

The tests assert real geometric matching well above the 12-inlier floor for
rotated/cropped variants, rejection of unrelated/noise/blank/low-texture
rasters, and the exact ratio/inlier boundaries. Synthetic point/descriptor tests
pin the 0.75 and 12 boundaries independently of these fixture margins.
