import type { ContentItem } from '../../content/types/content-item.types';
import { canonicalizeUrl } from '../../content/url-canonicalizer';
import { GROUPING_METHOD_VERSION, type MatchEvidence } from './match.types';
import { matchImageEvidence } from './media-evidence';

/** Optional link/reference fields a caller may pass from a raw item projection. */
export interface LinkReferenceFields {
  /** Post.linkUrl when present, in addition to the item URL. */
  linkUrl?: string | null;
  /** Explicit Reddit post/thing id this item crossposts or links to. */
  crosspostParentId?: string | null;
  /** Explicit Reddit reference ids captured by the fetcher, if any. */
  linkReferenceIds?: readonly string[];
}

export interface MaterialLinkFields {
  linkUrl?: string | null;
}

export type IdentityItem = ContentItem &
  LinkReferenceFields & {
    material: ContentItem['material'] & MaterialLinkFields;
  };

const REDDIT_COMMENT_PATH = /^\/(?:r\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/|$)/i;
const REDDIT_SHORT_PATH = /^\/([a-z0-9]+)\/?$/i;

/** Canonicalize one URL through the content canonicalizer, or null if invalid. */
export function canonicalUrlOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return canonicalizeUrl(trimmed);
  } catch {
    return null;
  }
}

function rawIdentityUrls(item: IdentityItem): (string | null | undefined)[] {
  const urls: (string | null | undefined)[] = [
    item.url,
    item.linkUrl,
    item.material.linkUrl,
  ];
  if (item.kind === 'reddit_post') {
    urls.push(
      item.material.linkSnapshot?.canonicalUrl,
      item.material.linkSnapshot?.finalUrl,
    );
  }
  return urls;
}

/** Canonical, deduped URLs that identify this item or its link target. */
export function canonicalIdentityUrls(item: IdentityItem): string[] {
  const urls = new Set<string>();
  for (const raw of rawIdentityUrls(item)) {
    const canonical = canonicalUrlOrNull(raw);
    if (canonical !== null) urls.add(canonical);
  }
  return [...urls];
}

/** Extract a lowercase Reddit post id from a Reddit thread/short URL. */
export function extractRedditPostId(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'redd.it') {
    const short = REDDIT_SHORT_PATH.exec(url.pathname);
    return short ? short[1].toLowerCase() : null;
  }
  if (host !== 'reddit.com' && !host.endsWith('.reddit.com')) return null;
  const match = REDDIT_COMMENT_PATH.exec(url.pathname);
  return match ? match[1].toLowerCase() : null;
}

function normalizeRedditReferenceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const id = trimmed.replace(/^t3_/i, '').toLowerCase();
  return /^[a-z0-9]+$/.test(id) ? id : null;
}

/** Explicit crosspost/link reference ids present on optional item fields. */
export function explicitLinkReferenceIds(item: IdentityItem): string[] {
  if (item.kind !== 'reddit_post') return [];
  const ids = new Set<string>();
  const parent = normalizeRedditReferenceId(item.crosspostParentId);
  if (parent !== null) ids.add(parent);
  for (const raw of item.linkReferenceIds ?? []) {
    const id = normalizeRedditReferenceId(raw);
    if (id !== null) ids.add(id);
  }
  return [...ids];
}

/**
 * Reddit post ids that identify this item's own thread or its linked target,
 * including explicit crosspost/link reference ids from optional item fields.
 */
export function redditTargetPostIds(item: IdentityItem): string[] {
  if (item.kind !== 'reddit_post') return [];
  const ids = new Set<string>();
  for (const raw of rawIdentityUrls(item)) {
    const id = extractRedditPostId(raw);
    if (id !== null) ids.add(id);
  }
  for (const id of explicitLinkReferenceIds(item)) ids.add(id);
  return [...ids];
}

function hasIntersection(
  left: readonly string[],
  right: readonly string[],
): boolean {
  const rightSet = new Set(right);
  return left.some((value) => rightSet.has(value));
}

function exactEvidence(): MatchEvidence {
  return {
    method: 'exact',
    score: 1,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}

/** Exact evidence when two same-kind items share a canonical URL. */
export function matchUrlEvidence(
  left: IdentityItem,
  right: IdentityItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  return hasIntersection(
    canonicalIdentityUrls(left),
    canonicalIdentityUrls(right),
  )
    ? exactEvidence()
    : null;
}

/**
 * Exact evidence when two same-kind Reddit items share any own, linked or
 * explicitly referenced Reddit post id.
 */
export function matchRedditTargetEvidence(
  left: IdentityItem,
  right: IdentityItem,
): MatchEvidence | null {
  if (left.kind !== right.kind || left.kind !== 'reddit_post') return null;
  return hasIntersection(redditTargetPostIds(left), redditTargetPostIds(right))
    ? exactEvidence()
    : null;
}

/** Combined URL and Reddit target/link identity evidence for same-kind items. */
export function matchLinkEvidence(
  left: IdentityItem,
  right: IdentityItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  return (
    matchUrlEvidence(left, right) ?? matchRedditTargetEvidence(left, right)
  );
}

/**
 * Stage-1 exact-identity evidence: same-kind canonical URL, Reddit target/link
 * reference, then exact stored image or ordered gallery evidence (method
 * `image`). Returns null when no exact evidence matches.
 */
export function matchExactIdentity(
  left: IdentityItem,
  right: IdentityItem,
): MatchEvidence | null {
  if (left.kind !== right.kind) return null;
  return matchLinkEvidence(left, right) ?? matchImageEvidence(left, right);
}
