export interface RedditPostGateFields {
  title: string;
  selftext?: string;
}

const REMOVAL_LABEL =
  /^\[\s*(?:deleted|removed)(?:\s+by\s+(?:user|moderator|reddit))?\s*\]$/i;
const REMOVAL_TEXT =
  /^(?:\[\s*(?:deleted|removed)\s*\]|(?:sorry,\s+)?this\s+post\s+(?:(?:was\s+)?(?:deleted|removed)|has\s+been\s+(?:deleted|removed))\b)/i;

/**
 * Defense-in-depth copy of the fetcher gate: never store a post the fetcher
 * returned after content deletion/removal, even if an older fetcher contract is
 * in use. Deleted authors are allowed; only removed post content is rejected.
 */
export function redditPostRemovalReason(
  post: RedditPostGateFields,
): string | null {
  const title = (post.title ?? '').trim();
  if (!title) return 'title missing';
  if (REMOVAL_LABEL.test(title)) return 'title is a removal marker';
  if (/^removed\s+by\s+moderator$/i.test(title)) {
    return 'title is a removal marker';
  }

  const selftext = (post.selftext ?? '').trim();
  if (REMOVAL_TEXT.test(selftext)) return 'selftext is a removal notice';
  return null;
}
