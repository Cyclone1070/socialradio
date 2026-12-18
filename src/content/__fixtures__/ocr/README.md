# OCR fixtures

Deterministic rendered-text rasters used by `src/content/ocr.spec.ts`,
`src/story/grouping/ocr-evidence.spec.ts` and the `StoryPrepService` OCR
integration tests. They are committed bytes, not generated during tests.

| Fixture | Purpose | Expected OCR |
|---|---|---|
| `headline-light.png` | 900x300 light screenshot, Arial | normalized headline text |
| `headline-dark-cropped.jpg` | same text on a 918x282 dark cropped JPEG in Verdana | identical normalized headline text |
| `other-headline.png` | unrelated rendered headline text | different normalized text |
| `short-generic.png` | `BREAKING NEWS` banner (13 normalized chars) | stored short text; rejected by grouping `ocrMinChars` |
| `blank.png` | blank white raster | null |
| `noise.png` | deterministic random grayscale noise | null |
| `degraded-low-confidence.png` | pixelated/degraded text real tesseract reads with garbled words and mean confidence below `OCR_MIN_MEAN_CONFIDENCE` | null |

The headline text is:

> City council approves new light rail line after late night budget vote.
> Construction is expected to begin next spring along the waterfront corridor.

The unrelated fixture reads:

> Museum announces summer exhibit featuring local photographers and archival maps.
> The gallery opens on Friday with free entry for students and residents.

`tessdata/eng.traineddata` is the English LSTM model from tesseract's fast
language data (Apache License 2.0, see `tessdata/LICENSE`), copied unchanged so
tests use the same language data offline regardless of the host's tessdata
setup. Tests still require a local `tesseract` binary (5.x recommended) on PATH
or at `OCR_TESSERACT_PATH`; production installs `tesseract-ocr` and
`tesseract-ocr-data-eng` in the runner image (see
`deployment/docker/Dockerfile`).
