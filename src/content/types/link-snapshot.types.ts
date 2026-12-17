import type { PostMediaFetchStatus } from './post-media.types';

export const LINK_SNAPSHOT_STATUSES = ['ok', 'failed'] as const;
export type LinkSnapshotStatus = (typeof LINK_SNAPSHOT_STATUSES)[number];

export const LINK_SNAPSHOT_FAILURE_CODES = [
  'unsafe_url',
  'invalid_redirect',
  'too_many_redirects',
  'body_too_large',
  'timeout',
  'network_error',
  'http_error',
  'auth_wall',
  'js_only',
  'empty',
  'unsupported_content',
  'extraction_failed',
  'missing_url',
] as const;
export type LinkSnapshotFailureCode =
  (typeof LINK_SNAPSHOT_FAILURE_CODES)[number];

/** A stored-media reference for an image in the readable article body. */
export interface LinkSnapshotImage {
  position: number;
  storedPath: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  caption: string | null;
  fetchStatus: PostMediaFetchStatus;
}

/**
 * The code-owned snapshot stored on post.link_snapshot. It never contains raw
 * HTML: only normalized text and references to stored media rows.
 */
export interface LinkSnapshot {
  status: LinkSnapshotStatus;
  canonicalUrl: string | null;
  finalUrl: string | null;
  title: string | null;
  siteName: string | null;
  author: string | null;
  publishedAt: string | null;
  text: string | null;
  truncated: boolean;
  images: LinkSnapshotImage[];
  failureCode: LinkSnapshotFailureCode | null;
  contentHash: string | null;
}
