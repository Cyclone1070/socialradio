export const SOURCE_KINDS = ['reddit', 'rss'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export interface SourceRef {
  kind: SourceKind;
  id: string;
}

export const CONTENT_SLOT_KINDS = ['call_in', 'news_roundup'] as const;
export type ContentSlotKind = (typeof CONTENT_SLOT_KINDS)[number];

/** The one source kind a slot kind accepts. */
export function expectedSourceKindForSlotKind(
  kind: ContentSlotKind,
): SourceKind {
  return kind === 'call_in' ? 'reddit' : 'rss';
}

export interface ContentSource {
  kind: SourceKind;
  id: string;
  name: string;
  url: string;
  lastCollectedAt: Date | null;
  cooldownUntil: Date | null;
  claimStartedAt: Date | null;
  createdAt: Date;
}
