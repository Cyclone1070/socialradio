import type { LocalFeatureKeypoint, LocalFeatureSet } from './local-features';
import { LOCAL_FEATURE_DESCRIPTOR_BYTES } from './local-features';

export interface LocalFeatureRatioMatch {
  source: number;
  target: number;
  ratio: number;
}

export interface LocalFeatureMatch {
  left: number;
  right: number;
  ratio: number;
}

export interface LocalFeatureMatchOptions {
  ratioTest: number;
  reprojectionTolerancePx: number;
  minInliers: number;
}

export interface LocalFeatureMatchResult {
  inliers: number;
  candidates: number;
  score: number;
}

/** Bound on deterministic model pairs tried from the lowest-ratio matches. */
const MAX_HYPOTHESIS_SEEDS = 256;
const POPCOUNT = (() => {
  const table = new Uint8Array(256);
  for (let value = 1; value < 256; value += 1) {
    table[value] = table[value >> 1] + (value & 1);
  }
  return table;
})();

function descriptorCount(set: LocalFeatureSet): number {
  if (
    !(set.descriptors instanceof Uint8Array) ||
    set.descriptors.length % LOCAL_FEATURE_DESCRIPTOR_BYTES !== 0
  ) {
    return 0;
  }
  return set.descriptors.length / LOCAL_FEATURE_DESCRIPTOR_BYTES;
}

function descriptorDistance(
  left: Uint8Array,
  leftOffset: number,
  right: Uint8Array,
  rightOffset: number,
): number {
  let distance = 0;
  for (let index = 0; index < LOCAL_FEATURE_DESCRIPTOR_BYTES; index += 1) {
    distance += POPCOUNT[left[leftOffset + index] ^ right[rightOffset + index]];
  }
  return distance;
}

/**
 * Nearest-neighbour ratio test from source descriptors to target descriptors.
 * Requires two target neighbours and accepts ratio <= threshold inclusively.
 */
export function ratioTestNearest(
  source: LocalFeatureSet,
  target: LocalFeatureSet,
  ratioThreshold: number,
): LocalFeatureRatioMatch[] {
  if (
    !Number.isFinite(ratioThreshold) ||
    ratioThreshold <= 0 ||
    ratioThreshold > 1
  ) {
    return [];
  }
  const sourceCount = descriptorCount(source);
  const targetCount = descriptorCount(target);
  if (sourceCount === 0 || targetCount < 2) return [];
  const matches: LocalFeatureRatioMatch[] = [];
  for (let sourceIndex = 0; sourceIndex < sourceCount; sourceIndex += 1) {
    let best = Number.POSITIVE_INFINITY;
    let second = Number.POSITIVE_INFINITY;
    let bestTarget = -1;
    for (let targetIndex = 0; targetIndex < targetCount; targetIndex += 1) {
      const distance = descriptorDistance(
        source.descriptors,
        sourceIndex * LOCAL_FEATURE_DESCRIPTOR_BYTES,
        target.descriptors,
        targetIndex * LOCAL_FEATURE_DESCRIPTOR_BYTES,
      );
      if (distance < best) {
        second = best;
        best = distance;
        bestTarget = targetIndex;
      } else if (distance < second) {
        second = distance;
      }
    }
    if (bestTarget >= 0 && second > 0 && best <= second * ratioThreshold) {
      matches.push({
        source: sourceIndex,
        target: bestTarget,
        ratio: best / second,
      });
    }
  }
  return matches;
}

/**
 * Union of directional ratio-test matches (left->right and right->left),
 * deduped per pair and ordered by ratio then indices. Both directions are
 * needed because a heavy crop has far fewer features than its larger source.
 */
export function candidateLocalFeatureMatches(
  left: LocalFeatureSet,
  right: LocalFeatureSet,
  ratioThreshold: number,
): LocalFeatureMatch[] {
  if (descriptorCount(left) === 0 || descriptorCount(right) === 0) return [];
  const merged = new Map<string, LocalFeatureMatch>();
  const add = (match: LocalFeatureMatch): void => {
    const key = `${match.left}:${match.right}`;
    const existing = merged.get(key);
    if (existing === undefined || match.ratio < existing.ratio) {
      merged.set(key, match);
    }
  };
  for (const match of ratioTestNearest(left, right, ratioThreshold)) {
    add({ left: match.source, right: match.target, ratio: match.ratio });
  }
  for (const match of ratioTestNearest(right, left, ratioThreshold)) {
    add({ left: match.target, right: match.source, ratio: match.ratio });
  }
  return [...merged.values()].sort(
    (first, second) =>
      first.ratio - second.ratio ||
      first.left - second.left ||
      first.right - second.right,
  );
}

function oneToOneMatches(
  matches: readonly LocalFeatureMatch[],
): LocalFeatureMatch[] {
  const usedLeft = new Set<number>();
  const usedRight = new Set<number>();
  const selected: LocalFeatureMatch[] = [];
  for (const match of matches) {
    if (usedLeft.has(match.left) || usedRight.has(match.right)) continue;
    usedLeft.add(match.left);
    usedRight.add(match.right);
    selected.push(match);
  }
  return selected;
}

/**
 * Deterministic RANSAC-free similarity verification: a uniform-scale rotation
 * plus translation is solved exactly from each pair of the lowest-ratio matches
 * (bounded to MAX_HYPOTHESIS_SEEDS seeds) and inliers are counted across all
 * matches within tolerancePx. Ties keep the first deterministic model.
 */
export function verifySimilarityInliers(
  leftPoints: readonly LocalFeatureKeypoint[],
  rightPoints: readonly LocalFeatureKeypoint[],
  matches: readonly Pick<LocalFeatureMatch, 'left' | 'right'>[],
  tolerancePx: number,
): number {
  if (!Number.isFinite(tolerancePx) || tolerancePx <= 0 || matches.length < 2) {
    return 0;
  }
  const valid: { left: LocalFeatureKeypoint; right: LocalFeatureKeypoint }[] =
    [];
  for (const match of matches) {
    if (
      !Number.isInteger(match.left) ||
      !Number.isInteger(match.right) ||
      match.left < 0 ||
      match.right < 0 ||
      match.left >= leftPoints.length ||
      match.right >= rightPoints.length
    ) {
      continue;
    }
    valid.push({
      left: leftPoints[match.left],
      right: rightPoints[match.right],
    });
  }
  const count = valid.length;
  if (count < 2) return 0;
  const leftX = new Float64Array(count);
  const leftY = new Float64Array(count);
  const rightX = new Float64Array(count);
  const rightY = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    leftX[index] = valid[index].left[0];
    leftY[index] = valid[index].left[1];
    rightX[index] = valid[index].right[0];
    rightY[index] = valid[index].right[1];
  }
  const seeds = Math.min(count, MAX_HYPOTHESIS_SEEDS);
  const toleranceSquared = tolerancePx * tolerancePx;
  let best = 0;
  for (let first = 0; first < seeds; first += 1) {
    for (let second = first + 1; second < seeds; second += 1) {
      const px = leftX[second] - leftX[first];
      const py = leftY[second] - leftY[first];
      const denominator = px * px + py * py;
      if (denominator < 1e-6) continue;
      const qx = rightX[second] - rightX[first];
      const qy = rightY[second] - rightY[first];
      const scaleCos = (qx * px + qy * py) / denominator;
      const scaleSin = (qy * px - qx * py) / denominator;
      const scaleSquared = scaleCos * scaleCos + scaleSin * scaleSin;
      if (scaleSquared < 1e-8 || scaleSquared > 1e8) continue;
      const tx =
        rightX[first] - (scaleCos * leftX[first] - scaleSin * leftY[first]);
      const ty =
        rightY[first] - (scaleSin * leftX[first] + scaleCos * leftY[first]);
      let inliers = 0;
      for (let index = 0; index < count; index += 1) {
        const mappedX = scaleCos * leftX[index] - scaleSin * leftY[index] + tx;
        const mappedY = scaleSin * leftX[index] + scaleCos * leftY[index] + ty;
        const dx = mappedX - rightX[index];
        const dy = mappedY - rightY[index];
        if (dx * dx + dy * dy <= toleranceSquared) inliers += 1;
      }
      if (inliers > best) {
        best = inliers;
        if (best === count) return best;
      }
    }
  }
  return best;
}

/**
 * Full single-pair match: union ratio test both directions, one-to-one greedy
 * assignment, deterministic similarity verification and calibrated minimum
 * inliers. Score is the inlier fraction of the smaller feature set.
 */
export function matchLocalFeatureSets(
  left: LocalFeatureSet,
  right: LocalFeatureSet,
  options: LocalFeatureMatchOptions,
): LocalFeatureMatchResult | null {
  if (!left || !right) return null;
  if (
    !Number.isFinite(options.ratioTest) ||
    options.ratioTest <= 0 ||
    options.ratioTest > 1 ||
    !Number.isFinite(options.reprojectionTolerancePx) ||
    options.reprojectionTolerancePx <= 0 ||
    !Number.isInteger(options.minInliers) ||
    options.minInliers < 1
  ) {
    return null;
  }
  if (
    descriptorCount(left) !== left.keypoints.length ||
    descriptorCount(right) !== right.keypoints.length ||
    left.keypoints.length < 2 ||
    right.keypoints.length < 2
  ) {
    return null;
  }
  const minimumCount = Math.min(left.keypoints.length, right.keypoints.length);
  if (minimumCount < options.minInliers) return null;
  const candidates = oneToOneMatches(
    candidateLocalFeatureMatches(left, right, options.ratioTest),
  );
  if (candidates.length < options.minInliers) return null;
  const inliers = verifySimilarityInliers(
    left.keypoints,
    right.keypoints,
    candidates,
    options.reprojectionTolerancePx,
  );
  if (inliers < options.minInliers) return null;
  return {
    inliers,
    candidates: candidates.length,
    score: inliers / minimumCount,
  };
}
