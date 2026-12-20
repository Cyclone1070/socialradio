import type { RedditCommentItem } from '../../content/types/content-item.types';
import type { LinkSnapshot } from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import type { RedditPostKind } from '../../content/types/post.types';
import type { SourceKind, SourceRef } from '../../content/types/source.types';
import type { QualityVerdict, StoryGateReasonCode } from '../story-gate.schema';

/** The two slot kinds. A story has the kind of the slot whose sources seeded it. */
export const STORY_KINDS = ['call_in', 'news_roundup'] as const;
export type StoryKind = (typeof STORY_KINDS)[number];

export const STORY_STATUSES = [
  'open',
  'approved',
  'parked',
  'held',
  'aired',
] as const;
export type StoryStatus = (typeof STORY_STATUSES)[number];

export const STORY_ITEM_KINDS = ['reddit_post', 'rss_article'] as const;
export type StoryItemKind = (typeof STORY_ITEM_KINDS)[number];

export const PARKED_REASONS = [
  'precheck_failed',
  'gate_failed',
  'stale',
  'duplicate',
  'writer_rejected',
] as const;
export type ParkedReason = (typeof PARKED_REASONS)[number];

export const STORY_MATCH_METHODS = [
  'exact',
  'minhash',
  'simhash',
  'image',
] as const;
export type StoryMatchMethod = (typeof STORY_MATCH_METHODS)[number];

/**
 * One collected comment stored inside story_item.payload. Dates are ISO
 * strings because payload is a jsonb snapshot, not a row with timestamps.
 */
export interface StoryItemComment extends Omit<
  RedditCommentItem,
  'publishedAt'
> {
  publishedAt: string;
}

/** The self-contained Reddit snapshot stored in story_item.payload. */
export interface RedditStoryItemPayload {
  postKind: RedditPostKind;
  body: string;
  comments: StoryItemComment[];
  linkSnapshot: LinkSnapshot | null;
  media: PostMediaData[];
}

/** The self-contained RSS snapshot stored in story_item.payload. */
export interface RssStoryItemPayload {
  summary: string;
  content: string | null;
  publication: string;
  link: string;
  linkSnapshot: LinkSnapshot | null;
  media: PostMediaData[];
}

export type StoryItemPayload = RedditStoryItemPayload | RssStoryItemPayload;

/** One story row as callers read it. */
export interface StoryData {
  id: string;
  channelId: string;
  kind: StoryKind;
  status: StoryStatus;
  title: string;
  materialVersion: number;
  gatedVersion: number;
  gateAttempts: number;
  qualityScore: number | null;
  qualityVerdict: QualityVerdict | null;
  qualityReason: string | null;
  qualityReasonCodes: StoryGateReasonCode[] | null;
  gatePromptVersion: string | null;
  gatedAt: Date | null;
  useByAt: Date;
  parkedReason: ParkedReason | null;
  heldBySlotId: string | null;
  heldByClaimId: string | null;
  heldAt: Date | null;
  airedSegmentId: string | null;
  airedAt: Date | null;
  cooldownUntil: Date | null;
  scriptRejectionCount: number;
  createdAt: Date;
  updatedAt: Date;
}

/** One story_item row as callers read it. */
export interface StoryItemData {
  id: string;
  channelId: string;
  storyId: string;
  itemKind: StoryItemKind;
  itemId: string;
  sourceKind: SourceKind;
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  author: string | null;
  score: number | null;
  publishedAt: Date;
  payload: StoryItemPayload;
  suppressed: boolean;
  position: number;
  addedAt: Date;
}

/** One story_match evidence row as callers read it. */
export interface StoryMatchData {
  id: string;
  pairKey: string;
  leftKind: StoryItemKind;
  leftItemId: string;
  rightKind: StoryItemKind;
  rightItemId: string;
  method: StoryMatchMethod;
  score: number | null;
  sameStory: boolean;
  methodVersion: string;
  createdAt: Date;
}

interface StoryItemMaterialBase {
  itemId: string;
  sourceKind: SourceKind;
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  author: string | null;
  score: number | null;
  publishedAt: Date;
}

export interface RedditStoryItemMaterial extends StoryItemMaterialBase {
  itemKind: 'reddit_post';
  payload: RedditStoryItemPayload;
}

export interface RssStoryItemMaterial extends StoryItemMaterialBase {
  itemKind: 'rss_article';
  payload: RssStoryItemPayload;
}

/**
 * One included item with all of its stored material, as the gate, writers and
 * reviewer see it. There are no excerpts or top-comment subsets here.
 */
export type StoryItemMaterial = RedditStoryItemMaterial | RssStoryItemMaterial;

/**
 * The complete material for one picked story: story identity and quality score
 * plus its included items with full stored payloads and media references.
 */
export interface StoryMaterial {
  id: string;
  kind: StoryKind;
  title: string;
  score: number | null;
  items: StoryItemMaterial[];
}

/** A grouping candidate made during a story-preparation pass. */
export interface StoryDraft {
  id: string;
  kind: StoryKind;
  title: string;
  items: StoryItemMaterial[];
  score: number;
}

/**
 * The scalar slot fields the picker needs, mapped by the channel from its Slot.
 * The story slice never imports a channel type.
 */
export interface SlotPick {
  id: string;
  kind: StoryKind;
  storyCount: number;
  maxItemsPerSource: number | null;
  sources: SourceRef[];
}

/** What pickForSlot returns: the stories now held under the claim token. */
export interface SlotPickResult {
  stories: StoryMaterial[];
}

/** The full stored material the quality gate judges for one material version. */
export interface StoryGateRequest {
  storyId: string;
  kind: StoryKind;
  title: string;
  materialVersion: number;
  items: StoryItemMaterial[];
}
