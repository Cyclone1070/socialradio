import { EntitySchema } from '@mikro-orm/core';
import { Channel } from '../../../channel/entities/channel.entity';
import { Segment } from '../../../channel/entities/segment.entity';
import { Slot } from '../../../channel/entities/slot.entity';
import { Story } from '../../../story/entities/story.entity';
import { StoryItem } from '../../../story/entities/story-item.entity';
import { StoryMatch } from '../../../story/entities/story-match.entity';

export const StorySchema = new EntitySchema<Story>({
  class: Story,
  tableName: 'story',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    channelId: {
      kind: 'm:1',
      entity: () => Channel,
      joinColumn: 'channel_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    kind: { type: 'string', length: 32, accessor: true },
    status: { type: 'string', length: 32, accessor: true },
    title: { type: 'text', accessor: true },
    materialVersion: { type: 'integer', default: 1, accessor: true },
    gatedVersion: { type: 'integer', default: 0, accessor: true },
    gateAttempts: { type: 'integer', default: 0, accessor: true },
    qualityScore: { type: 'integer', nullable: true, accessor: true },
    qualityVerdict: {
      type: 'string',
      length: 16,
      nullable: true,
      accessor: true,
    },
    qualityReason: { type: 'text', nullable: true, accessor: true },
    qualityReasonCodes: {
      type: 'json',
      nullable: true,
      accessor: true,
    },
    reporterSuitable: { type: 'boolean', default: false, accessor: true },
    gatePromptVersion: {
      type: 'string',
      length: 255,
      nullable: true,
      accessor: true,
    },
    gatedAt: { type: 'Date', nullable: true, accessor: true },
    useByAt: { type: 'Date', accessor: true },
    parkedReason: {
      type: 'string',
      length: 32,
      nullable: true,
      accessor: true,
    },
    heldBySlotId: {
      kind: 'm:1',
      entity: () => Slot,
      joinColumn: 'held_by_slot_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'set null',
    },
    heldByClaimId: {
      type: 'string',
      length: 255,
      nullable: true,
      accessor: true,
    },
    heldAt: { type: 'Date', nullable: true, accessor: true },
    reporterPiece: { type: 'boolean', default: false, accessor: true },
    airedSegmentId: {
      kind: 'm:1',
      entity: () => Segment,
      joinColumn: 'aired_segment_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'set null',
    },
    airedAt: { type: 'Date', nullable: true, accessor: true },
    cooldownUntil: { type: 'Date', nullable: true, accessor: true },
    scriptRejectionCount: {
      type: 'integer',
      default: 0,
      accessor: true,
    },
    createdAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
    updatedAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
  },
  indexes: [
    { properties: ['channelId', 'status', 'kind'] },
    { properties: ['useByAt'] },
    { properties: ['cooldownUntil'] },
    { properties: ['airedSegmentId'] },
  ],
  checks: [
    {
      name: 'story_kind_check',
      expression: "kind in ('call_in', 'news_roundup')",
    },
    {
      name: 'story_status_check',
      expression: "status in ('open', 'approved', 'parked', 'held', 'aired')",
    },
    {
      name: 'story_material_version_positive',
      expression: 'material_version >= 1',
    },
    {
      name: 'story_gated_version_bounds',
      expression: 'gated_version >= 0 and gated_version <= material_version',
    },
    {
      name: 'story_gate_attempts_non_negative',
      expression: 'gate_attempts >= 0',
    },
    {
      name: 'story_quality_score_bounds',
      expression:
        'quality_score is null or (quality_score >= 0 and quality_score <= 100)',
    },
    {
      name: 'story_quality_verdict_check',
      expression:
        "quality_verdict is null or quality_verdict in ('good', 'bad')",
    },
    {
      name: 'story_parked_reason_check',
      expression:
        "parked_reason is null or parked_reason in ('precheck_failed', 'gate_failed', 'stale', 'duplicate', 'writer_rejected')",
    },
    {
      name: 'story_approved_requires_gated_version',
      expression: "status != 'approved' or gated_version = material_version",
    },
    {
      name: 'story_aired_requires_aired_at',
      expression: "status != 'aired' or aired_at is not null",
    },
    {
      name: 'story_script_rejection_count_non_negative',
      expression: 'script_rejection_count >= 0',
    },
  ],
});

export const StoryItemSchema = new EntitySchema<StoryItem>({
  class: StoryItem,
  tableName: 'story_item',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    channelId: {
      kind: 'm:1',
      entity: () => Channel,
      joinColumn: 'channel_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    storyId: {
      kind: 'm:1',
      entity: () => Story,
      joinColumn: 'story_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    itemKind: { type: 'string', length: 32, accessor: true },
    itemId: { type: 'uuid', accessor: true },
    sourceKind: { type: 'string', length: 16, accessor: true },
    sourceId: { type: 'uuid', accessor: true },
    sourceName: { type: 'string', length: 255, accessor: true },
    title: { type: 'text', accessor: true },
    url: { type: 'text', accessor: true },
    author: { type: 'string', length: 255, nullable: true, accessor: true },
    score: { type: 'integer', nullable: true, accessor: true },
    publishedAt: { type: 'Date', accessor: true },
    payload: { type: 'json', accessor: true },
    suppressed: { type: 'boolean', default: false, accessor: true },
    position: { type: 'integer', accessor: true },
    addedAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
  },
  uniques: [
    { properties: ['channelId', 'itemKind', 'itemId'] },
    { properties: ['storyId', 'itemKind', 'itemId'] },
  ],
  indexes: [{ properties: ['channelId', 'suppressed'] }],
  checks: [
    {
      name: 'story_item_kind_check',
      expression: "item_kind in ('reddit_post', 'rss_article')",
    },
    {
      name: 'story_item_source_kind_check',
      expression: "source_kind in ('reddit', 'rss')",
    },
    {
      name: 'story_item_position_non_negative',
      expression: 'position >= 0',
    },
  ],
});

export const StoryMatchSchema = new EntitySchema<StoryMatch>({
  class: StoryMatch,
  tableName: 'story_match',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    pairKey: { type: 'string', length: 255, accessor: true },
    leftKind: { type: 'string', length: 32, accessor: true },
    leftItemId: { type: 'uuid', accessor: true },
    rightKind: { type: 'string', length: 32, accessor: true },
    rightItemId: { type: 'uuid', accessor: true },
    method: { type: 'string', length: 32, accessor: true },
    score: { type: 'double', nullable: true, accessor: true },
    sameStory: { type: 'boolean', accessor: true },
    methodVersion: { type: 'string', length: 255, accessor: true },
    createdAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
  },
  uniques: [{ properties: ['pairKey', 'method', 'methodVersion'] }],
  checks: [
    {
      name: 'story_match_method_check',
      expression: "method in ('exact', 'minhash', 'simhash', 'image')",
    },
    {
      name: 'story_match_left_kind_check',
      expression: "left_kind in ('reddit_post', 'rss_article')",
    },
    {
      name: 'story_match_right_kind_check',
      expression: "right_kind in ('reddit_post', 'rss_article')",
    },
  ],
});
