import type { ContentItem } from '../../content/types/content-item.types';
import {
  isValidPerceptualHash,
  perceptualHashHammingDistance,
} from '../../content/perceptual-hash';
import { GROUPING_CONSTANTS } from './constants';
import { GROUPING_METHOD_VERSION, type MatchEvidence } from './match.types';
import { storedImageEntries } from './media-evidence';

/**
 * Perceptual fingerprints aligned with the ordered unique image entries.
 * Missing, invalid or unsupported fingerprints stay as null placeholders so
 * they count as unmatched gallery entries instead of inflating overlap.
 */
export function imagePerceptualHashes(item: ContentItem): (string | null)[] {
  return storedImageEntries(item).map((entry) => entry.perceptualHash);
}

interface Alignment {
  matched: number;
  distanceSum: number;
}

function betterAlignment(left: Alignment, right: Alignment): Alignment {
  if (left.matched !== right.matched) {
    return left.matched > right.matched ? left : right;
  }
  return left.distanceSum <= right.distanceSum ? left : right;
}

/**
 * Order-aware alignment of two perceptual-hash galleries: the longest sequence
 * of pairs whose Hamming distance is at or below the calibrated cutoff, with
 * the smallest total distance breaking ties.
 */
function bestPerceptualAlignment(
  left: readonly (string | null)[],
  right: readonly (string | null)[],
): Alignment {
  const maxDistance = GROUPING_CONSTANTS.image.perceptualHashMaxHammingDistance;
  const empty = (): Alignment[] =>
    Array.from({ length: right.length + 1 }, () => ({
      matched: 0,
      distanceSum: 0,
    }));
  let previous = empty();
  let current = empty();
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = { matched: 0, distanceSum: 0 };
    for (let j = 1; j <= right.length; j += 1) {
      let best = betterAlignment(previous[j], current[j - 1]);
      const distance = perceptualHashHammingDistance(left[i - 1], right[j - 1]);
      if (distance !== null && distance <= maxDistance) {
        best = betterAlignment(best, {
          matched: previous[j - 1].matched + 1,
          distanceSum: previous[j - 1].distanceSum + distance,
        });
      }
      current[j] = best;
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

/**
 * Perceptual image evidence for two same-kind items. Valid stored fingerprints
 * are aligned in gallery order using the calibrated Hamming cutoff; overlap at
 * or above the gallery threshold yields score overlap * mean bit similarity.
 * Missing or short fingerprints and unsupported/missing bytes never match.
 */
export function matchPerceptualImageEvidence(
  left: ContentItem,
  right: ContentItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  const leftHashes = imagePerceptualHashes(left);
  const rightHashes = imagePerceptualHashes(right);
  if (
    !leftHashes.some(isValidPerceptualHash) ||
    !rightHashes.some(isValidPerceptualHash)
  ) {
    return null;
  }
  const alignment = bestPerceptualAlignment(leftHashes, rightHashes);
  const overlap =
    alignment.matched / Math.max(leftHashes.length, rightHashes.length);
  if (
    alignment.matched === 0 ||
    overlap < GROUPING_CONSTANTS.image.galleryOverlapThreshold
  ) {
    return null;
  }
  const averageDistance = alignment.distanceSum / alignment.matched;
  const similarity =
    1 - averageDistance / GROUPING_CONSTANTS.image.perceptualHashBits;
  return {
    method: 'image',
    score: overlap * similarity,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}
