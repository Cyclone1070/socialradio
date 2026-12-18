import type { ContentItem } from '../../content/types/content-item.types';
import {
  parseLocalFeatures,
  type LocalFeatureSet,
} from '../../content/local-features';
import {
  matchLocalFeatureSets,
  type LocalFeatureMatchOptions,
} from '../../content/local-feature-matching';
import { GROUPING_CONSTANTS } from './constants';
import { GROUPING_METHOD_VERSION, type MatchEvidence } from './match.types';
import { storedImageEntries } from './media-evidence';

const MATCH_OPTIONS: LocalFeatureMatchOptions = {
  ratioTest: GROUPING_CONSTANTS.image.featureRatioTest,
  reprojectionTolerancePx:
    GROUPING_CONSTANTS.image.featureReprojectionThresholdPx,
  minInliers: GROUPING_CONSTANTS.image.featureMinInliers,
};

/** Validated local-feature payloads aligned with ordered unique stored images. */
export function imageLocalFeatures(item: ContentItem): (string | null)[] {
  return storedImageEntries(item).map((entry) => entry.localFeatures);
}

function pairScore(
  left: LocalFeatureSet | null,
  right: LocalFeatureSet | null,
): number | null {
  if (left === null || right === null) return null;
  const result = matchLocalFeatureSets(left, right, MATCH_OPTIONS);
  return result === null ? null : result.score;
}

interface LocalFeatureAlignment {
  matched: number;
  scoreSum: number;
}

function betterAlignment(
  left: LocalFeatureAlignment,
  right: LocalFeatureAlignment,
): LocalFeatureAlignment {
  if (left.matched !== right.matched) {
    return left.matched > right.matched ? left : right;
  }
  return left.scoreSum >= right.scoreSum ? left : right;
}

/**
 * Order-aware alignment of local-feature galleries: longest sequence of entry
 * pairs that pass the ratio test and geometric inlier floor, with the highest
 * score sum breaking ties. Missing/invalid entries remain unmatched placeholders.
 */
function bestLocalFeatureAlignment(
  left: readonly (LocalFeatureSet | null)[],
  right: readonly (LocalFeatureSet | null)[],
): LocalFeatureAlignment {
  const empty = (): LocalFeatureAlignment[] =>
    Array.from({ length: right.length + 1 }, () => ({
      matched: 0,
      scoreSum: 0,
    }));
  let previous = empty();
  let current = empty();
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = { matched: 0, scoreSum: 0 };
    for (let j = 1; j <= right.length; j += 1) {
      let best = betterAlignment(previous[j], current[j - 1]);
      const score = pairScore(left[i - 1], right[j - 1]);
      if (score !== null) {
        best = betterAlignment(best, {
          matched: previous[j - 1].matched + 1,
          scoreSum: previous[j - 1].scoreSum + score,
        });
      }
      current[j] = best;
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length];
}

/**
 * Local-feature image evidence for two same-kind items. Stored payloads are
 * aligned in ordered unique gallery order, each pair is ratio-tested from both
 * sides and verified with a deterministic similarity model at the calibrated
 * minimum inlier count, and gallery overlap must reach the calibrated threshold.
 * Score is overlap times the mean verified pair score.
 */
export function matchLocalFeatureImageEvidence(
  left: ContentItem,
  right: ContentItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  const leftEntries = storedImageEntries(left);
  const rightEntries = storedImageEntries(right);
  if (leftEntries.length === 0 || rightEntries.length === 0) return null;
  const leftFeatures = leftEntries.map((entry) =>
    parseLocalFeatures(entry.localFeatures),
  );
  const rightFeatures = rightEntries.map((entry) =>
    parseLocalFeatures(entry.localFeatures),
  );
  if (
    !leftFeatures.some((features) => features !== null) ||
    !rightFeatures.some((features) => features !== null)
  ) {
    return null;
  }
  const alignment = bestLocalFeatureAlignment(leftFeatures, rightFeatures);
  const overlap =
    alignment.matched / Math.max(leftFeatures.length, rightFeatures.length);
  if (
    alignment.matched === 0 ||
    overlap < GROUPING_CONSTANTS.image.galleryOverlapThreshold
  ) {
    return null;
  }
  const averageScore = alignment.scoreSum / alignment.matched;
  return {
    method: 'image',
    score: overlap * averageScore,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}
