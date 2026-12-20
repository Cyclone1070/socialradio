import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
  SegmentSchema,
  BreakLinerSegmentSchema,
} from './channel.schema';
import { MusicTrackSchema, JingleSchema } from './media.schema';
import { StoryItemSchema, StoryMatchSchema, StorySchema } from './story.schema';
import {
  ArticleSchema,
  ArticleSourceSchema,
  CommentSchema,
  PostMediaSchema,
  PostSchema,
  RssFeedSchema,
  ScrapeJobSchema,
  SubredditSchema,
} from './content.schema';
import { UserSchema } from './user.schema';
import * as allSchemas from './index';

describe('EntitySchema Database Constraint Specifications', () => {
  describe('Accessor coverage', () => {
    it('routes every persisted scalar property through its entity accessors', () => {
      const offenders: string[] = [];

      for (const schema of Object.values(allSchemas)) {
        const meta = schema.meta as {
          className: string;
          class: { prototype: object };
          properties: Record<
            string,
            { kind?: unknown; accessor?: unknown } | undefined
          >;
        };

        for (const [name, prop] of Object.entries(meta.properties)) {
          if (!prop || prop.kind !== undefined || prop.accessor) {
            continue;
          }

          const descriptor = Object.getOwnPropertyDescriptor(
            meta.class.prototype,
            name,
          );
          if (descriptor?.get && descriptor?.set) {
            offenders.push(`${meta.className}.${name}`);
          }
        }
      }

      expect(offenders).toEqual([]);
    });
  });

  describe('ChannelSchema', () => {
    it('defines non-empty name, visibility enum, and positive play order checks', () => {
      const checkNames = (ChannelSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('channel_name_not_empty');
      expect(checkNames).toContain('channel_visibility_check');
      expect(checkNames).toContain('channel_play_order_positive');
    });

    it('configures foreign key mappings for ownerId and currentSegmentId', () => {
      const props = ChannelSchema.meta.properties;
      expect(props.name.accessor).toBe(true);
      expect(props.visibility.accessor).toBe(true);
      expect(props.currentPlayOrder.accessor).toBe(true);
      expect(props.id.accessor).toBe(true);
      expect(props.createdAt.accessor).toBe(true);

      expect(props.ownerId.kind).toBe('m:1');
      expect(props.ownerId.mapToPk).toBe(true);
      expect(props.ownerId.deleteRule).toBe('set null');

      expect(props.currentSegmentId.kind).toBe('m:1');
      expect(props.currentSegmentId.mapToPk).toBe(true);
      expect(props.currentSegmentId.deleteRule).toBe('set null');
    });

    it('has no legacy subscription or completed-post mappings', () => {
      const props = ChannelSchema.meta.properties as Record<string, unknown>;

      expect(props.subreddits).toBeUndefined();
      expect(props.completedPosts).toBeUndefined();
    });

    it('declares the line-up and story prep columns with checks', () => {
      const checkNames = (ChannelSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('channel_next_slot_position_positive');
      expect(checkNames).toContain('channel_loop_order_check');

      const props = ChannelSchema.meta.properties;
      expect(props.nextSlotPosition.accessor).toBe(true);
      expect(props.nextSlotPosition.default).toBe(1);
      expect(props.loopOrder.accessor).toBe(true);
      expect(props.loopOrder.nullable).toBe(true);
      expect(props.storyClaimId.accessor).toBe(true);
      expect(props.storyClaimId.nullable).toBe(true);
      expect(props.storyClaimedAt.accessor).toBe(true);
      expect(props.storyClaimedAt.nullable).toBe(true);
      expect(props.storyRetryAt.accessor).toBe(true);
      expect(props.storyRetryAt.nullable).toBe(true);
      expect(
        (props as unknown as Record<string, unknown>).reporterVoiceId,
      ).toBeUndefined();

      const loopCheck = (ChannelSchema.meta.checks ?? []).find(
        (c) => c.name === 'channel_loop_order_check',
      );
      expect(loopCheck?.expression).toContain('jsonb_typeof(loop_order)');
      expect(loopCheck?.expression).toContain("'array'");
      expect(loopCheck?.expression).toContain(
        'jsonb_array_length(loop_order) > 0',
      );
    });
  });

  describe('SlotSchema and SlotSourceSchema', () => {
    it('enforces slot kind, position, duration, story count and call-in checks', () => {
      const checkNames = (SlotSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'slot_kind_check',
          'slot_position_positive',
          'slot_duration_bounds',
          'slot_story_count_bounds',
          'slot_call_in_settings_check',
          'slot_max_items_per_source_check',
        ]),
      );
      const props = SlotSchema.meta.properties;
      expect(props.storyCount.default).toBe(1);
      expect(
        (props as unknown as Record<string, unknown>).allowFieldReporter,
      ).toBeUndefined();
      expect(props.focus.nullable).toBe(true);
      expect(props.maxItemsPerSource.nullable).toBe(true);
      expect(props.kind.accessor).toBe(true);
      expect(props.position.accessor).toBe(true);
      expect(props.durationSeconds.accessor).toBe(true);
      expect(props.channelId.kind).toBe('m:1');
      expect(props.channelId.mapToPk).toBe(true);
      expect(props.channelId.deleteRule).toBe('cascade');
      expect(props.sources.kind).toBe('1:m');

      const uniques = (SlotSchema.meta.uniques ?? []).map((unique) =>
        Array.isArray(unique.properties)
          ? unique.properties
          : [unique.properties],
      );
      expect(
        uniques.some(
          (set) => set.includes('channelId') && set.includes('position'),
        ),
      ).toBe(true);
      const indexes = (SlotSchema.meta.indexes ?? []).map((index) =>
        Array.isArray(index.properties) ? index.properties : [index.properties],
      );
      expect(indexes.some((set) => set.includes('channelId'))).toBe(true);
    });

    it('maps slot sources with restrict source FKs, exactly-one and kind-match checks', () => {
      const checkNames = (SlotSourceSchema.meta.checks ?? []).map(
        (c) => c.name,
      );
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'slot_source_kind_check',
          'slot_source_exactly_one_source_check',
          'slot_source_kind_match_check',
        ]),
      );
      const props = SlotSourceSchema.meta.properties;
      expect(props.slotId.kind).toBe('m:1');
      expect(props.slotId.mapToPk).toBe(true);
      expect(props.slotId.deleteRule).toBe('cascade');
      expect(props.redditSourceId.kind).toBe('m:1');
      expect(props.redditSourceId.mapToPk).toBe(true);
      expect(props.redditSourceId.nullable).toBe(true);
      expect(props.redditSourceId.deleteRule).toBe('restrict');
      expect(props.rssFeedId.kind).toBe('m:1');
      expect(props.rssFeedId.mapToPk).toBe(true);
      expect(props.rssFeedId.nullable).toBe(true);
      expect(props.rssFeedId.deleteRule).toBe('restrict');

      const uniqueSets = (SlotSourceSchema.meta.uniques ?? []).map((unique) =>
        Array.isArray(unique.properties)
          ? unique.properties
          : [unique.properties],
      );
      expect(
        uniqueSets.some(
          (set) => set.includes('slotId') && set.includes('redditSourceId'),
        ),
      ).toBe(true);
      expect(
        uniqueSets.some(
          (set) => set.includes('slotId') && set.includes('rssFeedId'),
        ),
      ).toBe(true);
    });
  });

  describe('SegmentSchema', () => {
    it('defines checks for play order, duration bounds, type, status, and subtype invariants', () => {
      const checkNames = (SegmentSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('segment_play_order_positive');
      expect(checkNames).toContain('segment_duration_bounds');
      expect(checkNames).toContain('segment_type_check');
      expect(checkNames).toContain('segment_status_check');
      expect(checkNames).toContain('segment_music_subtype_check');
      expect(checkNames).toContain('segment_slot_kind_check');
      expect(checkNames).not.toContain('segment_talk_subtype_check');

      const slotKindCheck = (SegmentSchema.meta.checks ?? []).find(
        (c) => c.name === 'segment_slot_kind_check',
      );
      expect(slotKindCheck?.expression).toContain('slot_kind is null');
      expect(slotKindCheck?.expression).toContain("'call_in'");
      expect(slotKindCheck?.expression).toContain("'news_roundup'");

      const props = SegmentSchema.meta.properties;
      expect(props.id.accessor).toBe(true);
      expect(props.playOrder.accessor).toBe(true);
      expect(props.durationSeconds.accessor).toBe(true);
      expect(props.createdAt.accessor).toBe(true);
      expect(props.slotId.kind).toBe('m:1');
      expect(props.slotId.mapToPk).toBe(true);
      expect(props.slotId.nullable).toBe(true);
      expect(props.slotId.deleteRule).toBe('set null');
      expect(props.slotKind.type).toBe('string');
      expect(props.slotKind.nullable).toBe(true);
      expect(props.slotKind.accessor).toBe(true);
      expect((props as Record<string, unknown>).clusterId).toBeUndefined();

      const checksTyingTalkToSlot = (SegmentSchema.meta.checks ?? []).filter(
        (c) =>
          /slot_id/.test(typeof c.expression === 'string' ? c.expression : ''),
      );
      expect(checksTyingTalkToSlot).toEqual([]);
    });

    it('admits the break liner type in the check and maps a break liner discriminator', () => {
      const typeCheck = (SegmentSchema.meta.checks ?? []).find(
        (c) => c.name === 'segment_type_check',
      );
      expect(typeCheck?.expression).toContain("'break_liner'");
      expect(typeCheck?.expression).not.toContain("'ad'");
      expect(BreakLinerSegmentSchema.meta.discriminatorValue).toBe(
        'break_liner',
      );
    });

    it('enforces unique compound index on (channelId, playOrder)', () => {
      const uniques = SegmentSchema.meta.uniques ?? [];
      const hasChannelPlayOrder = uniques.some((u) => {
        const props = Array.isArray(u.properties)
          ? u.properties
          : [u.properties];
        return props.includes('channelId') && props.includes('playOrder');
      });
      expect(hasChannelPlayOrder).toBe(true);
    });
  });

  describe('the advert is gone', () => {
    it('has no ad_track table and no ad discriminator', () => {
      const tables = Object.values(allSchemas)
        .filter((s) => typeof s === 'object' && s !== null && 'meta' in s)
        .map((s) => (s as { meta: { tableName?: string } }).meta.tableName);
      expect(tables).not.toContain('ad_track');
      expect(Object.values(allSchemas)).not.toContain(undefined);
    });
  });

  describe('MediaTrack Schemas', () => {
    it('enforces positive duration check and unique filePath on MusicTrackSchema', () => {
      const checkNames = (MusicTrackSchema.meta.checks ?? []).map(
        (c) => c.name,
      );
      expect(checkNames).toContain('music_track_duration_positive');
      expect(MusicTrackSchema.meta.properties.filePath.unique).toBe(true);
      expect(MusicTrackSchema.meta.properties.id.accessor).toBe(true);
      expect(MusicTrackSchema.meta.properties.title.accessor).toBe(true);
      expect(MusicTrackSchema.meta.properties.artist.accessor).toBe(true);
      expect(MusicTrackSchema.meta.properties.filePath.accessor).toBe(true);
      expect(MusicTrackSchema.meta.properties.durationSeconds.accessor).toBe(
        true,
      );
      expect(MusicTrackSchema.meta.properties.createdAt.accessor).toBe(true);
    });

    it('enforces positive duration check and unique filePath on JingleSchema', () => {
      const checkNames = (JingleSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('jingle_duration_positive');
      expect(JingleSchema.meta.properties.filePath.unique).toBe(true);
      expect(JingleSchema.meta.properties.id.accessor).toBe(true);
      expect(JingleSchema.meta.properties.name.accessor).toBe(true);
      expect(JingleSchema.meta.properties.filePath.accessor).toBe(true);
      expect(JingleSchema.meta.properties.durationSeconds.accessor).toBe(true);
      expect(JingleSchema.meta.properties.createdAt.accessor).toBe(true);
    });
  });

  describe('Content & User Schemas', () => {
    it('enforces the scrape job state check and queue indexes', () => {
      const checkNames = (ScrapeJobSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('scrape_job_state_check');
      expect(ScrapeJobSchema.meta.properties.dedupeKey.accessor).toBe(true);
      expect(ScrapeJobSchema.meta.properties.state.accessor).toBe(true);
      expect(ScrapeJobSchema.meta.properties.leaseOwner.accessor).toBe(true);

      const indexes = ScrapeJobSchema.meta.indexes ?? [];
      const activeDedupe = indexes.find(
        (index) => index.name === 'scrape_job_active_dedupe',
      );
      expect(activeDedupe?.expression).toContain(
        "where state in ('queued', 'running')",
      );
      expect(indexes).toHaveLength(3);
    });

    it('enforces non-empty name and valid comment order checks on SubredditSchema', () => {
      const checkNames = (SubredditSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('subreddit_name_not_empty');
      expect(checkNames).toContain('subreddit_comment_sort_check');
      expect(SubredditSchema.meta.properties.name.accessor).toBe(true);
      expect(SubredditSchema.meta.properties.commentSort.accessor).toBe(true);
      expect(SubredditSchema.meta.properties.commentSort.default).toBe('top');
      expect(SubredditSchema.meta.properties.id.accessor).toBe(true);
      expect(SubredditSchema.meta.properties.createdAt.accessor).toBe(true);
    });

    it('enforces user role enum check on UserSchema', () => {
      const checkNames = (UserSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('user_role_check');
      expect(UserSchema.meta.properties.email.accessor).toBe(true);
      expect(UserSchema.meta.properties.role.accessor).toBe(true);
      expect(UserSchema.meta.properties.id.accessor).toBe(true);
      expect(UserSchema.meta.properties.createdAt.accessor).toBe(true);
    });

    it('maps the user password hash through its private field and hides it', () => {
      const prop = UserSchema.meta.properties.passwordHash;
      expect(prop.accessor).toBe('_passwordHash');
      expect(prop).toMatchObject({ fieldName: 'password_hash' });
      expect(prop.hidden).toBe(true);
    });
  });

  describe('RSS source, article and provenance schemas', () => {
    it('validates feed identity, keeps fetch metadata nullable and indexes cooldown', () => {
      const checkNames = (RssFeedSchema.meta.checks ?? []).map((c) => c.name);
      expect(checkNames).toContain('rss_feed_name_not_empty');
      expect(checkNames).toContain('rss_feed_url_not_empty');
      expect(RssFeedSchema.meta.properties.url.unique).toBe(true);
      expect(RssFeedSchema.meta.properties.name.accessor).toBe(true);
      expect(RssFeedSchema.meta.properties.etag.nullable).toBe(true);
      expect(RssFeedSchema.meta.properties.lastModified.nullable).toBe(true);
      expect(RssFeedSchema.meta.properties.lastFetchedAt.accessor).toBe(true);
      const indexes = RssFeedSchema.meta.indexes ?? [];
      expect(
        indexes.some((index) =>
          (Array.isArray(index.properties)
            ? index.properties
            : [index.properties]
          ).includes('fetchCooldownUntil'),
        ),
      ).toBe(true);
    });

    it('makes canonical URLs unique and keeps article content optional', () => {
      expect(ArticleSchema.meta.properties.canonicalUrl.unique).toBe(true);
      expect(ArticleSchema.meta.properties.content.nullable).toBe(true);
      expect(ArticleSchema.meta.properties.author.nullable).toBe(true);
      expect(ArticleSchema.meta.properties.publishedAt.accessor).toBe(true);
      expect(ArticleSchema.meta.properties.firstSeenAt.accessor).toBe(true);
      const indexes = ArticleSchema.meta.indexes ?? [];
      expect(
        indexes.some((index) =>
          (Array.isArray(index.properties)
            ? index.properties
            : [index.properties]
          ).includes('publishedAt'),
        ),
      ).toBe(true);
    });

    it('links article provenance to both parents and dedupes both views', () => {
      const props = ArticleSourceSchema.meta.properties;
      expect(props.articleId.kind).toBe('m:1');
      expect(props.articleId.mapToPk).toBe(true);
      expect(props.articleId.deleteRule).toBe('cascade');
      expect(props.rssFeedId.kind).toBe('m:1');
      expect(props.rssFeedId.mapToPk).toBe(true);
      expect(props.rssFeedId.deleteRule).toBe('cascade');
      expect(props.guid.accessor).toBe(true);
      expect(props.originalUrl.accessor).toBe(true);
      const uniqueSets = (ArticleSourceSchema.meta.uniques ?? []).map(
        (unique) =>
          Array.isArray(unique.properties)
            ? unique.properties
            : [unique.properties],
      );
      expect(
        uniqueSets.some(
          (set) => set.includes('rssFeedId') && set.includes('guid'),
        ),
      ).toBe(true);
      expect(
        uniqueSets.some(
          (set) => set.includes('articleId') && set.includes('rssFeedId'),
        ),
      ).toBe(true);
    });
  });

  describe('Reddit post material and media schemas', () => {
    it('extends PostSchema with nullable material columns and a kind check', () => {
      const props = PostSchema.meta.properties;
      expect(props.author.nullable).toBe(true);
      expect(props.author.accessor).toBe(true);
      expect(props.url.nullable).toBe(true);
      expect(props.url.accessor).toBe(true);
      expect(props.kind.accessor).toBe(true);
      expect(props.kind.default).toBe('unknown');
      expect(props.linkUrl.nullable).toBe(true);
      expect(props.linkUrl.accessor).toBe(true);
      expect(props.linkSnapshot.nullable).toBe(true);
      expect(props.linkSnapshot.type).toBe('json');
      expect(props.linkSnapshot.accessor).toBe(true);
      expect(props.media.kind).toBe('1:m');
      const check = (PostSchema.meta.checks ?? []).find(
        (entry) => entry.name === 'post_kind_check',
      );
      expect(check?.expression).toContain("'gallery'");
      expect(check?.expression).toContain("'reddit_link'");
      expect(check?.expression).toContain("'unknown'");
    });

    it('adds a nullable author to CommentSchema', () => {
      const props = CommentSchema.meta.properties;
      expect(props.author.nullable).toBe(true);
      expect(props.author.accessor).toBe(true);
    });

    it('maps PostMediaSchema with cascade FK, order unique and checks', () => {
      expect(PostMediaSchema.meta.tableName).toBe('post_media');
      const props = PostMediaSchema.meta.properties;
      expect(props.id.accessor).toBe(true);
      expect(props.postId.kind).toBe('m:1');
      expect(props.postId.mapToPk).toBe(true);
      expect(props.postId.deleteRule).toBe('cascade');
      expect(props.position.accessor).toBe(true);
      expect(props.mediaKind.accessor).toBe(true);
      expect(props.sourceUrl.accessor).toBe(true);
      expect(props.storedPath.nullable).toBe(true);
      expect(props.sha256.nullable).toBe(true);
      expect(props.perceptualHash.nullable).toBe(true);
      expect(props.perceptualHash.accessor).toBe(true);
      expect(props.perceptualHash.length).toBe(32);
      expect(props.ocrText.nullable).toBe(true);
      expect(props.ocrText.accessor).toBe(true);
      expect(props.ocrConfidence.nullable).toBe(true);
      expect(props.ocrConfidence.accessor).toBe(true);
      expect(props.localFeatures.nullable).toBe(true);
      expect(props.localFeatures.accessor).toBe(true);
      expect(props.localFeatures.type).toBe('text');
      expect(props.width.nullable).toBe(true);
      expect(props.height.nullable).toBe(true);
      expect(props.fetchStatus.accessor).toBe(true);

      const uniqueSets = (PostMediaSchema.meta.uniques ?? []).map((unique) =>
        Array.isArray(unique.properties)
          ? unique.properties
          : [unique.properties],
      );
      expect(
        uniqueSets.some(
          (set) => set.includes('postId') && set.includes('position'),
        ),
      ).toBe(true);

      const checkNames = (PostMediaSchema.meta.checks ?? []).map(
        (entry) => entry.name,
      );
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'post_media_media_kind_check',
          'post_media_fetch_status_check',
          'post_media_position_non_negative',
          'post_media_ocr_confidence_range',
          'post_media_ocr_text_length',
          'post_media_local_features_length',
        ]),
      );
    });
  });

  describe('Story schemas', () => {
    function uniqueSets(schema: { meta: { uniques?: unknown[] } }): string[][] {
      return (schema.meta.uniques ?? []).map((unique) => {
        const properties = (unique as { properties: string | string[] })
          .properties;
        return Array.isArray(properties) ? properties : [properties];
      });
    }

    function indexSets(schema: { meta: { indexes?: unknown[] } }): string[][] {
      return (schema.meta.indexes ?? []).map((index) => {
        const properties = (index as { properties: string | string[] })
          .properties;
        return Array.isArray(properties) ? properties : [properties];
      });
    }

    function checkByName(
      schema: {
        meta: { checks?: readonly { name?: string; expression?: unknown }[] };
      },
      name: string,
    ): { name?: string; expression?: unknown } | undefined {
      return (schema.meta.checks ?? []).find((check) => check.name === name);
    }

    it('exports Story, StoryItem and StoryMatch from the schema index', () => {
      expect(allSchemas.StorySchema).toBe(StorySchema);
      expect(allSchemas.StoryItemSchema).toBe(StoryItemSchema);
      expect(allSchemas.StoryMatchSchema).toBe(StoryMatchSchema);
    });

    it('maps story columns, defaults, cascade and set-null foreign keys', () => {
      expect(StorySchema.meta.tableName).toBe('story');
      const props = StorySchema.meta.properties;
      expect(props.id.primary).toBe(true);
      expect(props.id.defaultRaw).toBe('gen_random_uuid()');
      expect(props.channelId.kind).toBe('m:1');
      expect(props.channelId.mapToPk).toBe(true);
      expect(props.channelId.deleteRule).toBe('cascade');
      expect(props.heldBySlotId.kind).toBe('m:1');
      expect(props.heldBySlotId.mapToPk).toBe(true);
      expect(props.heldBySlotId.nullable).toBe(true);
      expect(props.heldBySlotId.deleteRule).toBe('set null');
      expect(props.airedSegmentId.kind).toBe('m:1');
      expect(props.airedSegmentId.mapToPk).toBe(true);
      expect(props.airedSegmentId.nullable).toBe(true);
      expect(props.airedSegmentId.deleteRule).toBe('set null');
      expect(props.materialVersion.default).toBe(1);
      expect(props.gatedVersion.default).toBe(0);
      expect(props.gateAttempts.default).toBe(0);
      expect(
        (props as unknown as Record<string, unknown>).reporterSuitable,
      ).toBeUndefined();
      expect(
        (props as unknown as Record<string, unknown>).reporterPiece,
      ).toBeUndefined();
      expect(props.scriptRejectionCount.default).toBe(0);
      expect(props.qualityScore.nullable).toBe(true);
      expect(props.qualityVerdict.nullable).toBe(true);
      expect(props.qualityReason.nullable).toBe(true);
      expect(props.qualityReasonCodes.type).toBe('json');
      expect(props.qualityReasonCodes.nullable).toBe(true);
      expect(props.qualityReasonCodes.accessor).toBe(true);
      expect(props.useByAt.nullable).not.toBe(true);
      expect(props.useByAt.accessor).toBe(true);
      expect(props.createdAt.defaultRaw).toBe('now()');
      expect(props.updatedAt.defaultRaw).toBe('now()');
      for (const name of [
        'kind',
        'status',
        'title',
        'materialVersion',
        'gatedVersion',
        'gateAttempts',
        'qualityScore',
        'qualityVerdict',
        'qualityReason',
        'gatePromptVersion',
        'gatedAt',
        'parkedReason',
        'heldByClaimId',
        'heldAt',
        'airedAt',
        'cooldownUntil',
        'scriptRejectionCount',
        'createdAt',
        'updatedAt',
      ]) {
        expect(
          (props as Record<string, { accessor?: boolean }>)[name].accessor,
        ).toBe(true);
      }
    });

    it('declares the story lookup and trace indexes', () => {
      const indexes = indexSets(StorySchema);
      expect(
        indexes.some(
          (set) =>
            set.includes('channelId') &&
            set.includes('status') &&
            set.includes('kind'),
        ),
      ).toBe(true);
      expect(indexes.some((set) => set.includes('useByAt'))).toBe(true);
      expect(indexes.some((set) => set.includes('cooldownUntil'))).toBe(true);
      expect(indexes.some((set) => set.includes('airedSegmentId'))).toBe(true);
    });

    it('checks story enums, versions, quality, approval and airing invariants', () => {
      const checkNames = (StorySchema.meta.checks ?? []).map(
        (check) => check.name,
      );
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'story_kind_check',
          'story_status_check',
          'story_material_version_positive',
          'story_gated_version_bounds',
          'story_quality_score_bounds',
          'story_quality_verdict_check',
          'story_parked_reason_check',
          'story_approved_requires_gated_version',
          'story_aired_requires_aired_at',
        ]),
      );
      expect(checkByName(StorySchema, 'story_kind_check')?.expression).toBe(
        "kind in ('call_in', 'news_roundup')",
      );
      expect(checkByName(StorySchema, 'story_status_check')?.expression).toBe(
        "status in ('open', 'approved', 'parked', 'held', 'aired')",
      );
      expect(
        checkByName(StorySchema, 'story_material_version_positive')?.expression,
      ).toBe('material_version >= 1');
      expect(
        checkByName(StorySchema, 'story_gated_version_bounds')?.expression,
      ).toBe('gated_version >= 0 and gated_version <= material_version');
      expect(
        checkByName(StorySchema, 'story_quality_score_bounds')?.expression,
      ).toBe(
        'quality_score is null or (quality_score >= 0 and quality_score <= 100)',
      );
      expect(
        checkByName(StorySchema, 'story_quality_verdict_check')?.expression,
      ).toBe("quality_verdict is null or quality_verdict in ('good', 'bad')");
      expect(
        checkByName(StorySchema, 'story_parked_reason_check')?.expression,
      ).toBe(
        "parked_reason is null or parked_reason in ('precheck_failed', 'gate_failed', 'stale', 'duplicate', 'writer_rejected')",
      );
      expect(
        checkByName(StorySchema, 'story_approved_requires_gated_version')
          ?.expression,
      ).toBe("status != 'approved' or gated_version = material_version");
      expect(
        checkByName(StorySchema, 'story_aired_requires_aired_at')?.expression,
      ).toBe("status != 'aired' or aired_at is not null");
    });

    it('does not tie trace foreign keys, hold fields or claim ids to status checks', () => {
      const expressions = (StorySchema.meta.checks ?? [])
        .map((check) => check.expression ?? '')
        .join(' ');
      expect(expressions).not.toContain('aired_segment_id');
      expect(expressions).not.toContain('held_by_slot_id');
      expect(expressions).not.toContain('held_by_claim_id');
    });

    it('maps story_item with cascade parent FKs, payload, uniqueness and lookup index', () => {
      expect(StoryItemSchema.meta.tableName).toBe('story_item');
      const props = StoryItemSchema.meta.properties;
      expect(props.id.primary).toBe(true);
      expect(props.channelId.kind).toBe('m:1');
      expect(props.channelId.mapToPk).toBe(true);
      expect(props.channelId.deleteRule).toBe('cascade');
      expect(props.storyId.kind).toBe('m:1');
      expect(props.storyId.mapToPk).toBe(true);
      expect(props.storyId.deleteRule).toBe('cascade');
      expect(props.payload.type).toBe('json');
      expect(props.payload.nullable).not.toBe(true);
      expect(props.payload.accessor).toBe(true);
      expect(props.suppressed.default).toBe(false);
      for (const name of [
        'itemKind',
        'itemId',
        'sourceKind',
        'sourceId',
        'sourceName',
        'title',
        'url',
        'author',
        'score',
        'publishedAt',
        'suppressed',
        'position',
        'addedAt',
      ]) {
        expect(
          (props as Record<string, { accessor?: boolean }>)[name].accessor,
        ).toBe(true);
      }
      expect(props.author.nullable).toBe(true);
      expect(props.score.nullable).toBe(true);
      expect(props.addedAt.defaultRaw).toBe('now()');

      const unique = uniqueSets(StoryItemSchema);
      expect(
        unique.some(
          (set) =>
            set.includes('channelId') &&
            set.includes('itemKind') &&
            set.includes('itemId'),
        ),
      ).toBe(true);
      expect(
        unique.some(
          (set) =>
            set.includes('storyId') &&
            set.includes('itemKind') &&
            set.includes('itemId'),
        ),
      ).toBe(true);
      expect(
        indexSets(StoryItemSchema).some(
          (set) => set.includes('channelId') && set.includes('suppressed'),
        ),
      ).toBe(true);

      const checkNames = (StoryItemSchema.meta.checks ?? []).map(
        (check) => check.name,
      );
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'story_item_kind_check',
          'story_item_source_kind_check',
          'story_item_position_non_negative',
        ]),
      );
      expect(
        checkByName(StoryItemSchema, 'story_item_kind_check')?.expression,
      ).toBe("item_kind in ('reddit_post', 'rss_article')");
      expect(
        checkByName(StoryItemSchema, 'story_item_source_kind_check')
          ?.expression,
      ).toBe("source_kind in ('reddit', 'rss')");
    });

    it('maps story_match evidence only, with method/kind checks and the pair unique', () => {
      expect(StoryMatchSchema.meta.tableName).toBe('story_match');
      const props = StoryMatchSchema.meta.properties;
      expect(Object.keys(props).sort()).toEqual(
        [
          'id',
          'pairKey',
          'leftKind',
          'leftItemId',
          'rightKind',
          'rightItemId',
          'method',
          'score',
          'sameStory',
          'methodVersion',
          'createdAt',
        ].sort(),
      );
      expect(props.score.type).toBe('double');
      expect(props.score.nullable).toBe(true);
      expect(props.createdAt.defaultRaw).toBe('now()');
      for (const name of Object.keys(props)) {
        expect(
          (props as Record<string, { accessor?: boolean }>)[name].accessor,
        ).toBe(true);
      }
      expect(
        uniqueSets(StoryMatchSchema).some(
          (set) =>
            set.includes('pairKey') &&
            set.includes('method') &&
            set.includes('methodVersion'),
        ),
      ).toBe(true);
      const checkNames = (StoryMatchSchema.meta.checks ?? []).map(
        (check) => check.name,
      );
      expect(checkNames).toEqual(
        expect.arrayContaining([
          'story_match_method_check',
          'story_match_left_kind_check',
          'story_match_right_kind_check',
        ]),
      );
      expect(
        checkByName(StoryMatchSchema, 'story_match_method_check')?.expression,
      ).toBe("method in ('exact', 'minhash', 'simhash', 'image')");
    });
  });
});
