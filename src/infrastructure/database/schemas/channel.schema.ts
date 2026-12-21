import { EntitySchema, DeferMode } from '@mikro-orm/core';
import { Channel } from '../../../channel/entities/channel.entity';
import { ChannelVoiceRotation } from '../../../channel/entities/channel-voice-rotation.entity';
import { SegmentVoiceCast } from '../../../channel/entities/segment-voice-cast.entity';
import {
  Segment,
  MusicSegment,
  TalkSegment,
  JingleSegment,
  BreakLinerSegment,
} from '../../../channel/entities/segment.entity';
import { Slot } from '../../../channel/entities/slot.entity';
import { SlotSource } from '../../../channel/entities/slot-source.entity';
import { Subreddit } from '../../../content/entities/subreddit.entity';
import { RssFeed } from '../../../content/entities/rss-feed.entity';
import { User } from '../../../user/entities/user.entity';

export const ChannelSchema = new EntitySchema<Channel>({
  class: Channel,
  tableName: 'channel',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    name: { type: 'string', accessor: true },
    visibility: { type: 'string', default: 'public', accessor: true },
    ownerId: {
      kind: 'm:1',
      entity: () => User,
      joinColumn: 'owner_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'set null',
    },
    currentSegmentId: {
      kind: 'm:1',
      entity: () => Segment,
      joinColumn: 'current_segment_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'set null',
      deferMode: DeferMode.INITIALLY_DEFERRED,
    },
    currentPlayOrder: { type: 'integer', nullable: true, accessor: true },
    playheadStartedAt: { type: 'Date', nullable: true, accessor: true },
    lastActiveAt: { type: 'Date', nullable: true, accessor: true },
    bufferClaimId: { type: 'string', nullable: true, accessor: true },
    bufferClaimedAt: { type: 'Date', nullable: true, accessor: true },
    nextSlotPosition: { type: 'integer', default: 1, accessor: true },
    loopOrder: { type: 'json', nullable: true, accessor: true },
    storyClaimId: { type: 'string', nullable: true, accessor: true },
    storyClaimedAt: { type: 'Date', nullable: true, accessor: true },
    storyRetryAt: { type: 'Date', nullable: true, accessor: true },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
  },
  indexes: [{ properties: ['currentSegmentId'] }, { properties: ['ownerId'] }],
  checks: [
    { name: 'channel_name_not_empty', expression: 'length(trim(name)) > 0' },
    {
      name: 'channel_visibility_check',
      expression: "visibility in ('public', 'private')",
    },
    {
      name: 'channel_play_order_positive',
      expression: 'current_play_order is null or current_play_order >= 1',
    },
    {
      name: 'channel_next_slot_position_positive',
      expression: 'next_slot_position >= 1',
    },
    {
      name: 'channel_loop_order_check',
      expression:
        "loop_order is null or (jsonb_typeof(loop_order) = 'array' and jsonb_array_length(loop_order) > 0 and loop_order::text ~ '^\\[[1-9][0-9]*(, [1-9][0-9]*)*\\]$')",
    },
  ],
});

export const SlotSchema = new EntitySchema<Slot>({
  class: Slot,
  tableName: 'slot',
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
    kind: { type: 'string', accessor: true },
    position: { type: 'integer', accessor: true },
    durationSeconds: { type: 'integer', accessor: true },
    storyCount: { type: 'integer', default: 1, accessor: true },
    focus: { type: 'text', nullable: true, accessor: true },
    maxItemsPerSource: { type: 'integer', nullable: true, accessor: true },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
    updatedAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
    sources: {
      kind: '1:m',
      entity: () => SlotSource,
      mappedBy: 'slotId',
    },
  },
  uniques: [{ properties: ['channelId', 'position'] }],
  indexes: [{ properties: ['channelId'] }],
  checks: [
    {
      name: 'slot_kind_check',
      expression: "kind in ('call_in', 'news_roundup')",
    },
    { name: 'slot_position_positive', expression: 'position >= 1' },
    {
      name: 'slot_duration_bounds',
      expression: 'duration_seconds > 0 and duration_seconds <= 7200',
    },
    {
      name: 'slot_story_count_bounds',
      expression: 'story_count >= 1 and story_count <= 5',
    },
    {
      name: 'slot_call_in_settings_check',
      expression: "kind != 'call_in' or story_count = 1",
    },
    {
      name: 'slot_max_items_per_source_check',
      expression: 'max_items_per_source is null or max_items_per_source >= 1',
    },
  ],
});

export const SlotSourceSchema = new EntitySchema<SlotSource>({
  class: SlotSource,
  tableName: 'slot_source',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    slotId: {
      kind: 'm:1',
      entity: () => Slot,
      joinColumn: 'slot_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    sourceKind: { type: 'string', accessor: true },
    redditSourceId: {
      kind: 'm:1',
      entity: () => Subreddit,
      joinColumn: 'reddit_source_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'restrict',
    },
    rssFeedId: {
      kind: 'm:1',
      entity: () => RssFeed,
      joinColumn: 'rss_feed_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'restrict',
    },
  },
  uniques: [
    { properties: ['slotId', 'redditSourceId'] },
    { properties: ['slotId', 'rssFeedId'] },
  ],
  checks: [
    {
      name: 'slot_source_kind_check',
      expression: "source_kind in ('reddit', 'rss')",
    },
    {
      name: 'slot_source_exactly_one_source_check',
      expression: '(reddit_source_id is null) <> (rss_feed_id is null)',
    },
    {
      name: 'slot_source_kind_match_check',
      expression:
        "(source_kind = 'reddit' and reddit_source_id is not null) or (source_kind = 'rss' and rss_feed_id is not null)",
    },
  ],
});

export const SegmentSchema = new EntitySchema<Segment>({
  class: Segment,
  tableName: 'segment',
  discriminatorColumn: 'type',
  abstract: true,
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
    playOrder: { type: 'integer', accessor: true },
    audioUrl: { type: 'string', accessor: true },
    durationSeconds: { type: 'float', accessor: true },
    type: { type: 'string' },
    createdAt: {
      type: 'Date',
      defaultRaw: 'now()',
      accessor: true,
    },
    slotId: {
      kind: 'm:1',
      entity: () => Slot,
      joinColumn: 'slot_id',
      mapToPk: true,
      nullable: true,
      deleteRule: 'set null',
    },
    slotKind: { type: 'string', nullable: true, accessor: true },
  },
  uniques: [{ properties: ['channelId', 'playOrder'] }],
  indexes: [{ properties: ['channelId'] }],
  checks: [
    { name: 'segment_play_order_positive', expression: 'play_order >= 1' },
    {
      name: 'segment_duration_bounds',
      expression: 'duration_seconds > 0 and duration_seconds <= 7200',
    },
    {
      name: 'segment_type_check',
      expression: "type in ('music', 'talk', 'jingle', 'break_liner')",
    },
    {
      name: 'segment_status_check',
      expression:
        "status is null or status in ('generating', 'ready', 'failed')",
    },
    {
      name: 'segment_music_subtype_check',
      expression:
        "type != 'music' or (title is not null and artist is not null)",
    },
    {
      name: 'segment_slot_kind_check',
      expression:
        "slot_kind is null or slot_kind in ('call_in', 'news_roundup')",
    },
  ],
});

export const MusicSegmentSchema = new EntitySchema<MusicSegment, Segment>({
  class: MusicSegment,
  extends: SegmentSchema,
  discriminatorValue: 'music',
  properties: {
    title: { type: 'string', accessor: true },
    artist: { type: 'string', accessor: true },
  },
});

export const TalkSegmentSchema = new EntitySchema<TalkSegment, Segment>({
  class: TalkSegment,
  extends: SegmentSchema,
  discriminatorValue: 'talk',
  properties: {
    status: { type: 'string', default: 'generating', accessor: true },
    script: { type: 'json', nullable: true, accessor: true },
  },
});

export const JingleSegmentSchema = new EntitySchema<JingleSegment, Segment>({
  class: JingleSegment,
  extends: SegmentSchema,
  discriminatorValue: 'jingle',
  properties: {},
});

export const BreakLinerSegmentSchema = new EntitySchema<
  BreakLinerSegment,
  Segment
>({
  class: BreakLinerSegment,
  extends: SegmentSchema,
  discriminatorValue: 'break_liner',
  properties: {},
});

export const ChannelVoiceRotationSchema =
  new EntitySchema<ChannelVoiceRotation>({
    class: ChannelVoiceRotation,
    tableName: 'channel_voice_rotation',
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
      speaker: { type: 'string', accessor: true },
      lastVoiceId: { type: 'string', accessor: true },
      voiceCatalogVersion: { type: 'string', accessor: true },
      updatedAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
    },
    uniques: [{ properties: ['channelId', 'speaker'] }],
    checks: [
      {
        name: 'channel_voice_rotation_speaker_not_empty',
        expression: 'length(trim(speaker)) > 0',
      },
      {
        name: 'channel_voice_rotation_last_voice_not_empty',
        expression: 'length(trim(last_voice_id)) > 0',
      },
      {
        name: 'channel_voice_rotation_catalog_version_not_empty',
        expression: 'length(trim(voice_catalog_version)) > 0',
      },
    ],
  });

export const SegmentVoiceCastSchema = new EntitySchema<SegmentVoiceCast>({
  class: SegmentVoiceCast,
  tableName: 'segment_voice_cast',
  properties: {
    id: {
      type: 'uuid',
      primary: true,
      defaultRaw: 'gen_random_uuid()',
      accessor: true,
    },
    segmentId: {
      kind: 'm:1',
      entity: () => Segment,
      joinColumn: 'segment_id',
      mapToPk: true,
      deleteRule: 'cascade',
    },
    speaker: { type: 'string', accessor: true },
    voiceId: { type: 'string', accessor: true },
    voiceCatalogVersion: { type: 'string', accessor: true },
    createdAt: { type: 'Date', defaultRaw: 'now()', accessor: true },
  },
  uniques: [{ properties: ['segmentId', 'speaker'] }],
  indexes: [{ properties: ['segmentId'] }],
  checks: [
    {
      name: 'segment_voice_cast_speaker_not_empty',
      expression: 'length(trim(speaker)) > 0',
    },
    {
      name: 'segment_voice_cast_voice_id_not_empty',
      expression: 'length(trim(voice_id)) > 0',
    },
    {
      name: 'segment_voice_cast_catalog_version_not_empty',
      expression: 'length(trim(voice_catalog_version)) > 0',
    },
  ],
});
