import type { LinkSnapshot } from './link-snapshot.types';
import type { PostMediaData } from './post-media.types';
import type { RedditPostKind } from './post.types';
import type { SourceRef } from './source.types';

/** One collected comment as story preparation sees it. */
export interface RedditCommentItem {
  id: string;
  redditId: string;
  author: string | null;
  body: string;
  score: number;
  publishedAt: Date;
  parentRedditId: string | null;
  isOp: boolean;
}

export interface RedditPostMaterial {
  postKind: RedditPostKind;
  body: string;
  comments: RedditCommentItem[];
  linkSnapshot: LinkSnapshot | null;
  media: PostMediaData[];
}

export interface RssArticleMaterial {
  summary: string;
  content: string | null;
  publication: string;
}

interface ContentItemBase {
  source: SourceRef;
  title: string;
  url: string;
  author: string | null;
  publishedAt: Date;
}

/** Raw item identity plus the material grouping and gating are allowed to read. */
export interface RedditContentItem extends ContentItemBase {
  kind: 'reddit_post';
  itemId: string;
  material: RedditPostMaterial;
}

export interface RssContentItem extends ContentItemBase {
  kind: 'rss_article';
  itemId: string;
  material: RssArticleMaterial;
}

export type ContentItem = RedditContentItem | RssContentItem;
