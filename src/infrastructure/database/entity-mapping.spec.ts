import { MikroORM } from '@mikro-orm/postgresql';
import config from './mikro-orm.config';
import * as schemas from './schemas';
import { Channel } from '../../channel/entities/channel.entity';
import {
  MusicSegment,
  TalkSegment,
} from '../../channel/entities/segment.entity';
import { Comment } from '../../content/entities/comment.entity';
import { Post } from '../../content/entities/post.entity';
import { PostMedia } from '../../content/entities/post-media.entity';
import { RssFeed } from '../../content/entities/rss-feed.entity';
import { Article } from '../../content/entities/article.entity';
import { ArticleSource } from '../../content/entities/article-source.entity';
import { MusicTrack } from '../../media/entities/music-track.entity';
import { Slot } from '../../channel/entities/slot.entity';
import { SlotSource } from '../../channel/entities/slot-source.entity';
import { Story } from '../../story/entities/story.entity';
import { StoryItem } from '../../story/entities/story-item.entity';
import { StoryMatch } from '../../story/entities/story-match.entity';
import { serializeLocalFeatures } from '../../content/local-features';

const when = new Date('2026-01-01T00:00:00.000Z');
const CHANNEL_ID = '55555555-5555-5555-5555-555555555555';
const SUBREDDIT_ID = '22222222-2222-2222-2222-222222222222';
const POST_ID = '11111111-1111-1111-1111-111111111111';
const OTHER_SUBREDDIT_ID = '99999999-9999-9999-9999-999999999999';
const OTHER_POST_ID = '88888888-8888-8888-8888-888888888888';
const OTHER_CHANNEL_ID = '77777777-7777-7777-7777-777777777777';
const STORY_ID = 'abababab-abab-abab-abab-abababababab';
const SLOT_ID = '12121212-1212-1212-1212-121212121212';
const SEGMENT_ID = 'cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd';
const LOCAL_FEATURES = serializeLocalFeatures({
  width: 120,
  height: 90,
  keypoints: [
    [10, 20],
    [30, 40],
  ],
  descriptors: new Uint8Array(64).fill(0x5a),
});

describe('Database mapping round trips', () => {
  let orm: MikroORM;

  const fork = () => orm.em.fork();

  beforeAll(async () => {
    orm = await MikroORM.init({ ...config, connect: false });
  });

  afterAll(async () => {
    await orm.close(true);
  });

  it('reads parent keys back as scalars for rows loaded from the database', () => {
    const post = fork().map(Post, {
      id: POST_ID,
      subreddit_id: SUBREDDIT_ID,
      reddit_id: 'r1',
      title: 'title',
      body: 'body',
      score: 1,
      reddit_created_at: when,
      scraped_at: when,
      author: 'alice',
      url: 'https://www.reddit.com/r/x/comments/r1/title/',
      kind: 'link',
      link_url: 'https://example.com/story',
      link_snapshot: {
        status: 'ok',
        canonicalUrl: 'https://example.com/story',
        finalUrl: 'https://example.com/story',
        title: 'Story',
        siteName: 'Example',
        author: null,
        publishedAt: null,
        text: 'Hello',
        truncated: false,
        images: [],
        failureCode: null,
        contentHash: 'hash',
      },
    });
    const comment = fork().map(Comment, {
      id: '33333333-3333-3333-3333-333333333333',
      post_id: POST_ID,
      reddit_id: 'rc1',
      author: 'bob',
      body: 'body',
      score: 1,
      parent_reddit_id: null,
      is_op: false,
      reddit_created_at: when,
    });
    const media = fork().map(PostMedia, {
      id: '34343434-3434-3434-3434-343434343434',
      post_id: POST_ID,
      position: 0,
      media_kind: 'image',
      source_url: 'https://i.redd.it/a.jpeg',
      stored_path: 'reddit/images/hash.jpeg',
      sha256: 'a'.repeat(64),
      width: 1080,
      height: 720,
      fetch_status: 'stored',
      perceptual_hash: 'dhash64-v1:00000000000003ff',
      ocr_text: 'city council approves new light rail line',
      ocr_confidence: 0.94,
      local_features: LOCAL_FEATURES,
    });
    const segment = fork().map(MusicSegment, {
      id: '44444444-4444-4444-4444-444444444444',
      type: 'music',
      channel_id: CHANNEL_ID,
      play_order: 1,
      audio_url: 'audio.mp3',
      duration_seconds: 30,
      created_at: when,
      title: 'title',
      artist: 'artist',
    });
    const channel = fork().map(Channel, {
      id: CHANNEL_ID,
      name: 'channel',
      visibility: 'public',
      owner_id: null,
      current_segment_id: '44444444-4444-4444-4444-444444444444',
      current_play_order: 1,
      playhead_started_at: when,
      last_active_at: when,
      created_at: when,
    });

    expect(post.subredditId).toBe(SUBREDDIT_ID);
    expect(post.author).toBe('alice');
    expect(post.url).toBe('https://www.reddit.com/r/x/comments/r1/title/');
    expect(post.kind).toBe('link');
    expect(post.linkUrl).toBe('https://example.com/story');
    expect(post.linkSnapshot?.title).toBe('Story');
    expect(comment.postId).toBe(POST_ID);
    expect(comment.author).toBe('bob');
    expect(media.id).toBe('34343434-3434-3434-3434-343434343434');
    expect(media.postId).toBe(POST_ID);
    expect(media.position).toBe(0);
    expect(media.mediaKind).toBe('image');
    expect(media.sourceUrl).toBe('https://i.redd.it/a.jpeg');
    expect(media.storedPath).toBe('reddit/images/hash.jpeg');
    expect(media.sha256).toBe('a'.repeat(64));
    expect(media.width).toBe(1080);
    expect(media.height).toBe(720);
    expect(media.fetchStatus).toBe('stored');
    expect(media.perceptualHash).toBe('dhash64-v1:00000000000003ff');
    expect(media.ocrText).toBe('city council approves new light rail line');
    expect(media.ocrConfidence).toBe(0.94);
    expect(media.localFeatures).toBe(LOCAL_FEATURES);
    expect(segment.channelId).toBe(CHANNEL_ID);
    expect(channel.currentSegmentId).toBe(
      '44444444-4444-4444-4444-444444444444',
    );
  });

  it('maps RSS rows with nullable metadata and scalar provenance keys', () => {
    const feed = fork().map(RssFeed, {
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      name: 'Example News',
      url: 'https://example.com/feed.xml',
      last_fetched_at: when,
      fetch_started_at: when,
      fetch_cooldown_until: when,
      fetch_claim_id: 'claim-1',
      etag: '"etag-1"',
      last_modified: 'Wed, 17 Dec 2026 10:00:00 GMT',
      created_at: when,
    });
    const article = fork().map(Article, {
      id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      canonical_url: 'https://example.com/story',
      title: 'Story',
      summary: 'Summary',
      content: null,
      publication_name: 'Example News',
      author: null,
      published_at: when,
      first_seen_at: when,
    });
    const source = fork().map(ArticleSource, {
      id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
      article_id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      rss_feed_id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      guid: 'story-1',
      original_url: 'https://example.com/story',
      fetched_at: when,
    });

    expect(feed.etag).toBe('"etag-1"');
    expect(feed.lastFetchedAt).toEqual(when);
    expect(article.content).toBeNull();
    expect(article.firstSeenAt).toEqual(when);
    expect(source.articleId).toBe('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    expect(source.rssFeedId).toBe('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    expect(source.fetchedAt).toEqual(when);
  });

  it('saves parent keys for newly created entities', () => {
    const post = new Post(
      OTHER_SUBREDDIT_ID,
      'r9',
      'title',
      'body',
      4,
      when,
      when,
    );
    const comment = new Comment(
      OTHER_POST_ID,
      'rc9',
      'body',
      2,
      null,
      false,
      when,
    );
    const segment = new MusicSegment('title', 'artist');
    segment.channelId = OTHER_CHANNEL_ID;
    segment.playOrder = 1;
    segment.audioUrl = 'audio.mp3';
    segment.durationSeconds = 30;

    const payload = (entity: object) =>
      JSON.stringify(fork().getComparator().prepareEntity(entity));

    expect(payload(post)).toContain(OTHER_SUBREDDIT_ID);
    expect(payload(comment)).toContain(OTHER_POST_ID);
    expect(payload(segment)).toContain(OTHER_CHANNEL_ID);
  });

  it('maps story rows with scalar trace keys, gate state and reason codes', () => {
    const slotId = SLOT_ID;
    const segmentId = SEGMENT_ID;
    const story = fork().map(Story, {
      id: STORY_ID,
      channel_id: CHANNEL_ID,
      kind: 'call_in',
      status: 'aired',
      title: 'A concrete dilemma',
      material_version: 2,
      gated_version: 2,
      gate_attempts: 1,
      quality_score: 82,
      quality_verdict: 'good',
      quality_reason: 'Clear stakes and concrete details',
      quality_reason_codes: ['clear_stakes', 'concrete_details'],
      reporter_suitable: true,
      gate_prompt_version: 'gate-v1',
      gated_at: when,
      use_by_at: when,
      parked_reason: null,
      held_by_slot_id: slotId,
      held_by_claim_id: 'claim-1',
      held_at: when,
      reporter_piece: true,
      aired_segment_id: segmentId,
      aired_at: when,
      cooldown_until: when,
      script_rejection_count: 1,
      created_at: when,
      updated_at: when,
    });

    expect(story.id).toBe(STORY_ID);
    expect(story.channelId).toBe(CHANNEL_ID);
    expect(story.kind).toBe('call_in');
    expect(story.status).toBe('aired');
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(2);
    expect(story.qualityScore).toBe(82);
    expect(story.qualityVerdict).toBe('good');
    expect(story.qualityReason).toBe('Clear stakes and concrete details');
    expect(story.qualityReasonCodes).toEqual([
      'clear_stakes',
      'concrete_details',
    ]);
    expect(story.reporterSuitable).toBe(true);
    expect(story.gatePromptVersion).toBe('gate-v1');
    expect(story.gatedAt).toEqual(when);
    expect(story.useByAt).toEqual(when);
    expect(story.parkedReason).toBeNull();
    expect(story.heldBySlotId).toBe(slotId);
    expect(story.heldByClaimId).toBe('claim-1');
    expect(story.heldAt).toEqual(when);
    expect(story.reporterPiece).toBe(true);
    expect(story.airedSegmentId).toBe(segmentId);
    expect(story.airedAt).toEqual(when);
    expect(story.cooldownUntil).toEqual(when);
    expect(story.scriptRejectionCount).toBe(1);
    expect(story.createdAt).toEqual(when);
    expect(story.updatedAt).toEqual(when);
  });

  it('maps story_item rows and their jsonb payload snapshot', () => {
    const payload = {
      postKind: 'text',
      body: 'The whole post body',
      comments: [
        {
          id: 'comment-1',
          redditId: 'rc1',
          author: 'bob',
          body: 'A kept comment',
          score: 2,
          publishedAt: '2026-12-16T01:00:00.000Z',
          parentRedditId: null,
          isOp: false,
        },
      ],
      linkSnapshot: null,
      media: [],
    };
    const item = fork().map(StoryItem, {
      id: 'efefefef-efef-efef-efef-efefefefefef',
      channel_id: CHANNEL_ID,
      story_id: STORY_ID,
      item_kind: 'reddit_post',
      item_id: POST_ID,
      source_kind: 'reddit',
      source_id: SUBREDDIT_ID,
      source_name: 'AskReddit',
      title: 'Post title',
      url: 'https://www.reddit.com/r/AskReddit/comments/r1/title/',
      author: 'alice',
      score: 42,
      published_at: when,
      payload,
      suppressed: true,
      position: 0,
      added_at: when,
    });

    expect(item.channelId).toBe(CHANNEL_ID);
    expect(item.storyId).toBe(STORY_ID);
    expect(item.itemKind).toBe('reddit_post');
    expect(item.itemId).toBe(POST_ID);
    expect(item.sourceKind).toBe('reddit');
    expect(item.sourceId).toBe(SUBREDDIT_ID);
    expect(item.sourceName).toBe('AskReddit');
    expect(item.title).toBe('Post title');
    expect(item.url).toBe(
      'https://www.reddit.com/r/AskReddit/comments/r1/title/',
    );
    expect(item.author).toBe('alice');
    expect(item.score).toBe(42);
    expect(item.publishedAt).toEqual(when);
    expect(item.payload).toEqual(payload);
    expect(item.suppressed).toBe(true);
    expect(item.position).toBe(0);
    expect(item.addedAt).toEqual(when);
  });

  it('maps story_match evidence rows with score, method and pair key', () => {
    const match = fork().map(StoryMatch, {
      id: 'fefefefe-fefe-fefe-fefe-fefefefefefe',
      pair_key: 'reddit_post:a|reddit_post:b',
      left_kind: 'reddit_post',
      left_item_id: POST_ID,
      right_kind: 'reddit_post',
      right_item_id: OTHER_POST_ID,
      method: 'minhash',
      score: 0.91,
      same_story: true,
      method_version: 'v1',
      created_at: when,
    });

    expect(match.id).toBe('fefefefe-fefe-fefe-fefe-fefefefefefe');
    expect(match.pairKey).toBe('reddit_post:a|reddit_post:b');
    expect(match.leftKind).toBe('reddit_post');
    expect(match.leftItemId).toBe(POST_ID);
    expect(match.rightKind).toBe('reddit_post');
    expect(match.rightItemId).toBe(OTHER_POST_ID);
    expect(match.method).toBe('minhash');
    expect(match.score).toBe(0.91);
    expect(match.sameStory).toBe(true);
    expect(match.methodVersion).toBe('v1');
    expect(match.createdAt).toEqual(when);
  });

  it('saves story parent and trace keys for newly created entities', () => {
    const story = new Story(OTHER_CHANNEL_ID, 'call_in', 'open', 'Title', when);
    story.heldBySlotId = SLOT_ID;
    story.airedSegmentId = SEGMENT_ID;
    const item = new StoryItem(
      OTHER_CHANNEL_ID,
      STORY_ID,
      'reddit_post',
      OTHER_POST_ID,
      'reddit',
      OTHER_SUBREDDIT_ID,
      'AskReddit',
      'Title',
      'https://example.com',
      when,
      {
        postKind: 'text',
        body: 'Body',
        comments: [],
        linkSnapshot: null,
        media: [],
      },
      0,
    );
    const match = new StoryMatch(
      'reddit_post:a|reddit_post:b',
      'reddit_post',
      POST_ID,
      'reddit_post',
      OTHER_POST_ID,
      'exact',
      null,
      true,
      'v1',
      when,
    );
    const payload = (entity: object) =>
      JSON.stringify(fork().getComparator().prepareEntity(entity));

    expect(payload(story)).toContain(OTHER_CHANNEL_ID);
    expect(payload(story)).toContain(SLOT_ID);
    expect(payload(story)).toContain(SEGMENT_ID);
    expect(payload(item)).toContain(OTHER_CHANNEL_ID);
    expect(payload(item)).toContain(STORY_ID);
    expect(payload(match)).toContain('reddit_post:a|reddit_post:b');
  });

  it('maps the channel line-up state, slots and slot sources', () => {
    const channel = fork().map(Channel, {
      id: CHANNEL_ID,
      name: 'channel',
      visibility: 'public',
      owner_id: null,
      current_segment_id: null,
      current_play_order: null,
      playhead_started_at: null,
      last_active_at: null,
      buffer_claim_id: null,
      buffer_claimed_at: null,
      next_slot_position: 2,
      loop_order: [2, 1],
      story_claim_id: 'claim-1',
      story_claimed_at: when,
      story_retry_at: when,
      reporter_voice_id: 'voice-1',
      created_at: when,
    });
    const slot = fork().map(Slot, {
      id: '12121212-1212-1212-1212-121212121212',
      channel_id: CHANNEL_ID,
      kind: 'news_roundup',
      position: 2,
      duration_seconds: 900,
      story_count: 2,
      focus: 'local politics',
      allow_field_reporter: true,
      max_items_per_source: 1,
      created_at: when,
      updated_at: when,
    });
    const redditSource = fork().map(SlotSource, {
      id: '13131313-1313-1313-1313-131313131313',
      slot_id: '12121212-1212-1212-1212-121212121212',
      source_kind: 'reddit',
      reddit_source_id: SUBREDDIT_ID,
      rss_feed_id: null,
    });
    const rssSource = fork().map(SlotSource, {
      id: '14141414-1414-1414-1414-141414141414',
      slot_id: '12121212-1212-1212-1212-121212121212',
      source_kind: 'rss',
      reddit_source_id: null,
      rss_feed_id: '15151515-1515-1515-1515-151515151515',
    });

    expect(channel.nextSlotPosition).toBe(2);
    expect(channel.loopOrder).toEqual([2, 1]);
    expect(channel.storyClaimId).toBe('claim-1');
    expect(channel.storyClaimedAt).toEqual(when);
    expect(channel.storyRetryAt).toEqual(when);
    expect(channel.reporterVoiceId).toBe('voice-1');
    expect(slot.channelId).toBe(CHANNEL_ID);
    expect(slot.kind).toBe('news_roundup');
    expect(slot.storyCount).toBe(2);
    expect(slot.focus).toBe('local politics');
    expect(slot.allowFieldReporter).toBe(true);
    expect(slot.maxItemsPerSource).toBe(1);
    expect(slot.updatedAt).toEqual(when);
    expect(redditSource.slotId).toBe('12121212-1212-1212-1212-121212121212');
    expect(redditSource.sourceKind).toBe('reddit');
    expect(redditSource.redditSourceId).toBe(SUBREDDIT_ID);
    expect(redditSource.rssFeedId).toBeNull();
    expect(rssSource.sourceKind).toBe('rss');
    expect(rssSource.redditSourceId).toBeNull();
    expect(rssSource.rssFeedId).toBe('15151515-1515-1515-1515-151515151515');
  });

  it('maps talk segment slot ownership and nullable slot kind as scalars', () => {
    const talk = fork().map(TalkSegment, {
      id: '45454545-4545-4545-4545-454545454545',
      type: 'talk',
      channel_id: CHANNEL_ID,
      play_order: 2,
      audio_url: 'talk.mp3',
      duration_seconds: 900,
      created_at: when,
      slot_id: SLOT_ID,
      slot_kind: 'call_in',
      status: 'ready',
      script: null,
      outline: null,
    });
    const unowned = fork().map(TalkSegment, {
      id: '46464646-4646-4646-4646-464646464646',
      type: 'talk',
      channel_id: CHANNEL_ID,
      play_order: 3,
      audio_url: 'talk-2.mp3',
      duration_seconds: 900,
      created_at: when,
      slot_id: null,
      slot_kind: null,
      status: 'generating',
      script: null,
      outline: null,
    });

    expect(talk.slotId).toBe(SLOT_ID);
    expect(talk.slotKind).toBe('call_in');
    expect(talk.status).toBe('ready');
    expect(unowned.slotId).toBeNull();
    expect(unowned.slotKind).toBeNull();
  });

  it('saves talk segment slot ownership keys for newly created entities', () => {
    const talk = new TalkSegment();
    talk.channelId = OTHER_CHANNEL_ID;
    talk.playOrder = 2;
    talk.audioUrl = 'talk.mp3';
    talk.durationSeconds = 900;
    talk.slotId = SLOT_ID;
    talk.slotKind = 'news_roundup';

    const payload = JSON.stringify(fork().getComparator().prepareEntity(talk));

    expect(payload).toContain(OTHER_CHANNEL_ID);
    expect(payload).toContain(SLOT_ID);
    expect(payload).toContain('news_roundup');
  });

  it('keeps no shadow copies of mapped columns', () => {
    const shadows: string[] = [];
    for (const schema of Object.values(schemas)) {
      const meta = schema.meta as {
        className: string;
        properties: Record<string, { persist?: boolean } | undefined>;
      };
      for (const [name, prop] of Object.entries(meta.properties)) {
        if (prop?.persist === false) {
          shadows.push(`${meta.className}.${name}`);
        }
      }
    }

    expect(shadows).toEqual([]);
  });

  it('round trips scalar-only entities', () => {
    const track = fork().map(MusicTrack, {
      id: '66666666-6666-6666-6666-666666666666',
      title: 'Song',
      artist: 'Band',
      file_path: 'song.mp3',
      duration_seconds: 12,
      created_at: when,
    });

    expect(track.title).toBe('Song');
    expect(track.artist).toBe('Band');
    expect(track.durationSeconds).toBe(12);
  });

  it('maps every column with the snake_case convention', () => {
    const entities = Object.values(orm.getMetadata().getAll()).map((meta) => ({
      className: meta.className,
      props: meta.props.map((prop) => ({
        name: prop.name,
        fieldNames: prop.fieldNames,
        joinColumns: prop.joinColumns,
        inverseJoinColumns: prop.inverseJoinColumns,
      })),
    }));

    // A metadata set that came back empty would make this pass for the wrong reason.
    expect(entities.length).toBeGreaterThanOrEqual(9);
    expect(columnCasingOffenders(entities)).toEqual([]);
  });

  it('reports a camelCase column, so the convention is really enforced', () => {
    const offenders = columnCasingOffenders([
      {
        className: 'Ghost',
        props: [{ name: 'redditId', fieldNames: ['redditId'] }],
      },
      {
        className: 'Fine',
        props: [{ name: 'redditId', fieldNames: ['reddit_id'] }],
      },
    ]);

    expect(offenders).toEqual(['Ghost.redditId -> redditId']);
  });
});

/**
 * Every persisted column is snake_case, whatever kind of property produced it:
 * a scalar column, a foreign key, or one side of a pivot table. Scalar columns
 * are the ones that drift, because a relationship usually names its join column
 * explicitly while a scalar silently takes the naming strategy's default.
 */
type EntityShape = {
  className: string;
  props: {
    name: string;
    fieldNames?: string[];
    joinColumns?: string[];
    inverseJoinColumns?: string[];
  }[];
};

function columnCasingOffenders(entities: EntityShape[]): string[] {
  const offenders: string[] = [];

  for (const entity of entities) {
    for (const prop of entity.props) {
      if (prop.name.includes('__inverse')) {
        continue;
      }

      const columns = [
        ...(prop.fieldNames ?? []),
        ...(prop.joinColumns ?? []),
        ...(prop.inverseJoinColumns ?? []),
      ];

      for (const column of columns) {
        if (!/^[a-z][a-z0-9_]*$/.test(column)) {
          offenders.push(`${entity.className}.${prop.name} -> ${column}`);
        }
      }
    }
  }

  return offenders;
}
