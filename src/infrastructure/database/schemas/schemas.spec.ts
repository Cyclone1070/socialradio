import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
  SegmentSchema,
  BreakLinerSegmentSchema,
} from './channel.schema';
import { MusicTrackSchema, JingleSchema } from './media.schema';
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

    it('declares the line-up, story prep and reporter columns with checks', () => {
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
      expect(props.reporterVoiceId.accessor).toBe(true);
      expect(props.reporterVoiceId.nullable).toBe(true);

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
      expect(props.allowFieldReporter.default).toBe(false);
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
      expect(checkNames).toContain('segment_talk_subtype_check');

      const props = SegmentSchema.meta.properties;
      expect(props.id.accessor).toBe(true);
      expect(props.playOrder.accessor).toBe(true);
      expect(props.durationSeconds.accessor).toBe(true);
      expect(props.createdAt.accessor).toBe(true);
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
        ]),
      );
    });
  });
});
