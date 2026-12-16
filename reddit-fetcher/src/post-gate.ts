export interface PostRemovalFields {
  title: string;
  selftext: string;
  /** Text of the real rendered `post-removed-banner` slot, empty if absent. */
  removedBanner?: string | null;
}

const REMOVAL_LABEL =
  /^\[\s*(?:deleted|removed)(?:\s+by\s+(?:user|moderator|reddit))?\s*\]$/i;
const REMOVAL_TEXT =
  /^(?:\[\s*(?:deleted|removed)\s*\]|(?:sorry,\s+)?this\s+post\s+(?:(?:was\s+)?(?:deleted|removed)|has\s+been\s+(?:deleted|removed))\b)/i;

/**
 * Fail-closed gate for post content Reddit has already deleted or removed. This
 * is used on rendered feed posts and again on the thread before comments are
 * collected. A deleted author is not a removed post: author deletion alone is
 * deliberately ignored.
 */
export function postRemovalReason(fields: PostRemovalFields): string | null {
  const removedBanner = (fields.removedBanner ?? '').trim();
  if (removedBanner) return 'post-removed-banner present';

  const title = (fields.title ?? '').trim();
  if (!title) return 'title missing';
  if (REMOVAL_LABEL.test(title)) return 'title is a removal marker';
  if (/^removed\s+by\s+moderator$/i.test(title)) {
    return 'title is a removal marker';
  }

  const selftext = (fields.selftext ?? '').trim();
  if (REMOVAL_TEXT.test(selftext)) return 'selftext is a removal notice';
  return null;
}
