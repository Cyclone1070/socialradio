// Public data shapes served to the backend (moved verbatim from the old
// backend RedditScraperService).

/** Comment orders the backend is allowed to ask Reddit for. */
export const COMMENT_SORTS = ['top', 'controversial'] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];
export const DEFAULT_COMMENT_SORT: CommentSort = 'top';

export function isCommentSort(value: unknown): value is CommentSort {
  return (
    typeof value === 'string' &&
    (COMMENT_SORTS as readonly string[]).includes(value)
  );
}

export interface RedditPostData {
  id: string;
  title: string;
  selftext?: string;
  author: string;
  score: number;
  created_utc: number;
  /** Absolute Reddit thread URL from the rendered permalink. */
  url?: string | null;
  /** Rendered post format; `unknown` when the markup does not identify one. */
  kind?: RedditPostKind;
  /** Absolute external or Reddit-thread target for link posts. */
  link_url?: string | null;
  /** Ordered image/gallery source URLs as rendered on the feed. */
  image_urls?: string[];
}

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

export interface RedditCommentData {
  id: string;
  body: string;
  author: string;
  score: number;
  parent_id: string;
  created_utc: number;
}
