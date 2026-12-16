export const COMMENT_SORTS = ['top', 'controversial'] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];
export const DEFAULT_COMMENT_SORT: CommentSort = 'top';

export interface SubredditData {
  id: string;
  name: string;
  lastScrapedAt: Date | null;
  createdAt: Date;
}
