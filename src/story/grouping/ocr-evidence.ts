import type { ContentItem } from '../../content/types/content-item.types';
import { normalizeOcrText, OCR_MIN_MEAN_CONFIDENCE } from '../../content/ocr';
import { GROUPING_CONSTANTS } from './constants';
import { GROUPING_METHOD_VERSION, type MatchEvidence } from './match.types';
import { storedImageEntries } from './media-evidence';

/** OCR text aligned with the ordered unique stored image entries (null when absent). */
export function imageOcrTexts(item: ContentItem): (string | null)[] {
  return storedImageEntries(item).map((entry) => entry.ocrText);
}

function ocrTokenSet(
  entry: ReturnType<typeof storedImageEntries>[number],
): ReadonlySet<string> | null {
  if (entry.ocrText === null || entry.ocrConfidence === null) return null;
  if (entry.ocrConfidence < OCR_MIN_MEAN_CONFIDENCE) return null;
  const normalized = normalizeOcrText(entry.ocrText);
  if (normalized.length < GROUPING_CONSTANTS.image.ocrMinChars) return null;
  const tokens = normalized.split(' ');
  if (tokens.length < GROUPING_CONSTANTS.image.ocrMinWords) return null;
  return new Set(tokens);
}

function tokenJaccard(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): number {
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  if (shared === 0) return 0;
  return shared / (left.size + right.size - shared);
}

interface OcrAlignment {
  matched: number;
  similaritySum: number;
}

function betterAlignment(
  left: OcrAlignment,
  right: OcrAlignment,
): OcrAlignment {
  if (left.matched !== right.matched) {
    return left.matched > right.matched ? left : right;
  }
  return left.similaritySum >= right.similaritySum ? left : right;
}

/**
 * Order-aware alignment of OCR token sets: the longest sequence of gallery
 * pairs whose token Jaccard reaches the calibrated threshold, with the highest
 * total similarity breaking ties.
 */
function bestOcrAlignment(
  left: readonly (ReadonlySet<string> | null)[],
  right: readonly (ReadonlySet<string> | null)[],
): OcrAlignment {
  const threshold = GROUPING_CONSTANTS.image.ocrJaccardThreshold;
  const empty = (): OcrAlignment[] =>
    Array.from({ length: right.length + 1 }, () => ({
      matched: 0,
      similaritySum: 0,
    }));
  let previous = empty();
  let current = empty();
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = { matched: 0, similaritySum: 0 };
    for (let j = 1; j <= right.length; j += 1) {
      let best = betterAlignment(previous[j], current[j - 1]);
      const leftTokens = left[i - 1];
      const rightTokens = right[j - 1];
      if (leftTokens !== null && rightTokens !== null) {
        const similarity = tokenJaccard(leftTokens, rightTokens);
        if (similarity >= threshold) {
          best = betterAlignment(best, {
            matched: previous[j - 1].matched + 1,
            similaritySum: previous[j - 1].similaritySum + similarity,
          });
        }
      }
      current[j] = best;
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

/**
 * Normalized OCR text evidence for two same-kind items. Usable OCR requires
 * stored confidence at or above the extraction floor, the calibrated minimum
 * character/word counts, and a token-set Jaccard at or above the calibrated
 * threshold. Gallery alignment follows unique stored image order with missing
 * OCR entries kept as placeholders; overlap must reach the gallery threshold.
 * The score is overlap * mean matched token Jaccard, so identical text scores
 * 1 and exact/perceptual evidence checked earlier remains preferred.
 */
export function matchOcrImageEvidence(
  left: ContentItem,
  right: ContentItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  const leftEntries = storedImageEntries(left);
  const rightEntries = storedImageEntries(right);
  if (leftEntries.length === 0 || rightEntries.length === 0) return null;
  const leftTokens = leftEntries.map((entry) => ocrTokenSet(entry));
  const rightTokens = rightEntries.map((entry) => ocrTokenSet(entry));
  if (
    !leftTokens.some((tokens) => tokens !== null) ||
    !rightTokens.some((tokens) => tokens !== null)
  ) {
    return null;
  }
  const alignment = bestOcrAlignment(leftTokens, rightTokens);
  const overlap =
    alignment.matched / Math.max(leftTokens.length, rightTokens.length);
  if (
    alignment.matched === 0 ||
    overlap < GROUPING_CONSTANTS.image.galleryOverlapThreshold
  ) {
    return null;
  }
  const averageSimilarity = alignment.similaritySum / alignment.matched;
  return {
    method: 'image',
    score: overlap * averageSimilarity,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}
