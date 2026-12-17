import type { ContentItem } from '../../content/types/content-item.types';
import { GROUPING_CONSTANTS } from './constants';
import { GROUPING_METHOD_VERSION, type MatchEvidence } from './match.types';

interface StoredImageRow {
  fetchStatus: 'stored' | 'failed' | 'metadata_only';
  sha256: string | null;
  storedPath: string | null;
}

function storedImageIdentity(row: StoredImageRow): string | null {
  if (row.fetchStatus !== 'stored') return null;
  const sha = row.sha256?.trim().toLowerCase();
  if (sha) return sha;
  const storedPath = row.storedPath?.trim();
  return storedPath ? storedPath : null;
}

/**
 * Ordered unique stored image identities for a Reddit item. SHA-256 is the
 * preferred identity, with storedPath as the stored fallback. Failed and
 * metadata-only rows are ignored, and mirrored post-media/link-snapshot
 * entries are deduped by identity at their first position. RSS items have no
 * image evidence in this slice.
 */
export function imageHashes(item: ContentItem): string[] {
  if (item.kind !== 'reddit_post') return [];

  const entries: { position: number; order: number; identity: string }[] = [];
  let order = 0;
  for (const media of item.material.media) {
    if (media.mediaKind === 'video') continue;
    const identity = storedImageIdentity(media);
    if (identity === null) continue;
    entries.push({ position: media.position, order, identity });
    order += 1;
  }
  for (const image of item.material.linkSnapshot?.images ?? []) {
    const identity = storedImageIdentity(image);
    if (identity === null) continue;
    entries.push({ position: image.position, order, identity });
    order += 1;
  }

  entries.sort(
    (left, right) => left.position - right.position || left.order - right.order,
  );
  const seen = new Set<string>();
  const hashes: string[] = [];
  for (const entry of entries) {
    if (seen.has(entry.identity)) continue;
    seen.add(entry.identity);
    hashes.push(entry.identity);
  }
  return hashes;
}

/** Exact-set Jaccard overlap of image identities; 0 for an empty set. */
export function imageSetOverlap(
  left: readonly string[],
  right: readonly string[],
): number {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  if (leftSet.size === 0 || rightSet.size === 0) return 0;
  let shared = 0;
  for (const value of leftSet) {
    if (rightSet.has(value)) shared += 1;
  }
  if (shared === 0) return 0;
  return shared / (leftSet.size + rightSet.size - shared);
}

/**
 * Order-aware gallery overlap: the longest common subsequence of the two
 * ordered image-identity lists divided by the longer list length. Identical
 * galleries score 1, reordered galleries score lower, and disjoint or empty
 * galleries score 0.
 */
export function galleryOverlap(
  left: readonly string[],
  right: readonly string[],
): number {
  if (left.length === 0 || right.length === 0) return 0;
  let previous = new Array<number>(right.length + 1).fill(0);
  let current = new Array<number>(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = 0;
    for (let j = 1; j <= right.length; j += 1) {
      current[j] =
        left[i - 1] === right[j - 1]
          ? previous[j - 1] + 1
          : Math.max(previous[j], current[j - 1]);
    }
    [previous, current] = [current, previous];
  }
  return previous[right.length] / Math.max(left.length, right.length);
}

/**
 * Exact stored-image/gallery evidence for two same-kind items. Identical
 * ordered galleries (including one identical image) score 1; partial
 * galleries match only at or above the calibrated gallery overlap threshold
 * and report that overlap ratio as their score. Everything else is null.
 */
export function matchImageEvidence(
  left: ContentItem,
  right: ContentItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  const leftHashes = imageHashes(left);
  const rightHashes = imageHashes(right);
  if (leftHashes.length === 0 || rightHashes.length === 0) return null;
  if (imageSetOverlap(leftHashes, rightHashes) === 0) return null;
  const overlap = galleryOverlap(leftHashes, rightHashes);
  if (overlap < GROUPING_CONSTANTS.image.galleryOverlapThreshold) return null;
  return {
    method: 'image',
    score: overlap,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}
