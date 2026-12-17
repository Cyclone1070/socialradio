import type { LinkSnapshot } from './link-snapshot.types';
import type { PostMediaData } from './post-media.types';

export const REDDIT_POST_KINDS = [
  'text',
  'image',
  'gallery',
  'link',
  'reddit_link',
  'video',
  'unknown',
] as const;
export type RedditPostKind = (typeof REDDIT_POST_KINDS)[number];

/**
 * The post and comment shapes this slice hands to whoever reads content.
 *
 * They are what callers use, not the rows: the store keeps timestamps and the
 * comment collection, and none of that crosses.
 */
export interface PostData {
  id: string;
  subredditId: string;
  redditId: string;
  title: string;
  body: string;
  score: number;
  author?: string | null;
  url?: string | null;
  publishedAt?: Date;
  kind?: RedditPostKind;
  linkUrl?: string | null;
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

export interface CommentData {
  id: string;
  postId: string;
  redditId: string;
  body: string;
  score: number;
  parentRedditId: string | null;
  isOp: boolean;
  author?: string | null;
  publishedAt?: Date;
}
