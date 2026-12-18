import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import type { Provider } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { ContentContract } from '../content/content.contract';
import { computePerceptualHash } from '../content/perceptual-hash';
import { recognizeImageText } from '../content/ocr';
import { computeLocalFeatures } from '../content/local-features';
import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../content/types/content-item.types';
import type { LinkSnapshot } from '../content/types/link-snapshot.types';
import type { PostMediaData } from '../content/types/post-media.types';
import type { ContentSource, SourceRef } from '../content/types/source.types';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import { StoryMatch } from './entities/story-match.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { StoryMatchService } from './story-match.service';
import { StoryPrepService } from './story-prep.service';
import {
  StoryClaimOwnershipGuard,
  StoryClaimLostError,
} from './story-claim.guard';
import {
  STORY_LOOKBACK_HOURS,
  STORY_RAW_WINDOW_DAYS,
  STORY_USE_BY_HOURS,
} from './story.constants';
import { storyItemPayloadFromContentItem } from './story-item.mapper';
import type { StoryKind, StoryStatus } from './types/story.types';
import { GROUPING_METHOD_VERSION } from './grouping/match.types';
import { minhashNearDuplicate } from './grouping/minhash';
import { itemText, wordShingles } from './grouping/text';
import { pairKey } from './grouping/pair-key';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CHANNEL = 'channel-1';
const REDDIT_SOURCE: SourceRef = { kind: 'reddit', id: 'sub-1' };
const RSS_SOURCE: SourceRef = { kind: 'rss', id: 'feed-1' };
function fixtureFingerprint(name: string): string {
  const hash = computePerceptualHash(
    readFileSync(
      join(__dirname, '../content/__fixtures__/perceptual-hash', name),
    ),
  );
  if (hash === null) throw new Error(`fixture ${name} did not fingerprint`);
  return hash;
}
type OcrFixture = NonNullable<Awaited<ReturnType<typeof recognizeImageText>>>;
const ocrFixtureCache = new Map<string, Promise<OcrFixture>>();
function fixtureOcr(name: string): Promise<OcrFixture> {
  const cached = ocrFixtureCache.get(name);
  if (cached !== undefined) return cached;
  const pending = recognizeImageText(
    readFileSync(join(__dirname, '../content/__fixtures__/ocr', name)),
    {
      tessdataDir: join(__dirname, '../content/__fixtures__/ocr/tessdata'),
      timeoutMs: 15_000,
    },
  ).then((result) => {
    if (result === null) throw new Error(`fixture ${name} was not recognized`);
    return result;
  });
  ocrFixtureCache.set(name, pending);
  return pending;
}
const localFeatureFixtureCache = new Map<string, Promise<string>>();
function fixtureLocalFeatures(name: string): Promise<string> {
  const cached = localFeatureFixtureCache.get(name);
  if (cached !== undefined) return cached;
  const pending = computeLocalFeatures(
    readFileSync(
      join(__dirname, '../content/__fixtures__/local-features', name),
    ),
  ).then((result) => {
    if (result === null) {
      throw new Error(`fixture ${name} had no local features`);
    }
    return result;
  });
  localFeatureFixtureCache.set(name, pending);
  return pending;
}
const EMPTY_RESULT = {
  itemsScanned: 0,
  itemsSkipped: 0,
  itemsIncluded: 0,
  itemsSuppressed: 0,
  storiesCreated: 0,
  storiesReopened: 0,
  matchesRecorded: 0,
  negativeComparisonsRecorded: 0,
  cachedComparisonsReused: 0,
};

function expectedUseBy(kind: StoryKind, publishedAt: Date): Date {
  return new Date(publishedAt.getTime() + STORY_USE_BY_HOURS[kind] * HOUR_MS);
}

function contentSource(ref: SourceRef, name: string): ContentSource {
  return {
    kind: ref.kind,
    id: ref.id,
    name,
    url: 'https://example.com/source',
    lastCollectedAt: null,
    cooldownUntil: null,
    claimStartedAt: null,
    createdAt: NOW,
  };
}

function makeSnapshot(overrides: Partial<LinkSnapshot> = {}): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: 'https://example.com/linked-story',
    finalUrl: 'https://example.com/linked-story?ref=1',
    title: 'Linked story title',
    siteName: 'Example Site',
    author: 'Reporter Name',
    publishedAt: '2026-12-16T08:00:00.000Z',
    text: 'Complete linked article text included in the snapshot.',
    truncated: false,
    images: [],
    failureCode: null,
    contentHash: 'snapshot-content-hash',
    ...overrides,
  };
}

function makeMedia(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://i.redd.it/a.jpg',
    storedPath: 'media/images/a.jpg',
    sha256: 'a'.repeat(64),
    width: 1080,
    height: 720,
    fetchStatus: 'stored',
    ...overrides,
  };
}

interface RedditItemOptions {
  itemId?: string;
  source?: SourceRef;
  title?: string;
  url?: string;
  author?: string | null;
  publishedAt?: Date;
  body?: string;
  postKind?: RedditContentItem['material']['postKind'];
  comments?: RedditContentItem['material']['comments'];
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

function redditItem(options: RedditItemOptions = {}): RedditContentItem {
  const itemId = options.itemId ?? 'reddit-item-1';
  return {
    kind: 'reddit_post',
    itemId,
    source: options.source ?? REDDIT_SOURCE,
    title: options.title ?? 'A collected Reddit post title',
    url:
      options.url ??
      `https://www.reddit.com/r/example/comments/${itemId}/post/`,
    author: options.author === undefined ? 'op-author' : options.author,
    publishedAt: options.publishedAt ?? new Date(NOW.getTime() - HOUR_MS),
    material: {
      postKind: options.postKind ?? 'text',
      body: options.body ?? 'Complete collected Reddit post body.',
      comments: options.comments ?? [],
      linkSnapshot:
        options.linkSnapshot === undefined ? null : options.linkSnapshot,
      media: options.media ?? [],
    },
  };
}

interface RssItemOptions {
  itemId?: string;
  source?: SourceRef;
  title?: string;
  url?: string;
  author?: string | null;
  publishedAt?: Date;
  summary?: string;
  content?: string | null;
  publication?: string;
}

function rssItem(options: RssItemOptions = {}): RssContentItem {
  const itemId = options.itemId ?? 'rss-item-1';
  return {
    kind: 'rss_article',
    itemId,
    source: options.source ?? RSS_SOURCE,
    title: options.title ?? 'A collected RSS article title',
    url: options.url ?? `https://news.example.com/story/${itemId}`,
    author: options.author === undefined ? null : options.author,
    publishedAt: options.publishedAt ?? new Date(NOW.getTime() - HOUR_MS),
    material: {
      summary: options.summary ?? 'Complete collected RSS summary.',
      content:
        options.content === undefined
          ? 'Complete collected RSS article content.'
          : options.content,
      publication: options.publication ?? 'Example News',
    },
  };
}

interface StorySeedOptions {
  id?: string;
  kind?: StoryKind;
  status?: StoryStatus;
  title?: string;
  materialVersion?: number;
  gatedVersion?: number;
  useByAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
  cooldownUntil?: Date | null;
  airedAt?: Date | null;
  qualityScore?: number | null;
  qualityVerdict?: 'good' | 'bad' | null;
}

function makeStory(options: StorySeedOptions = {}): Story {
  const story = new Story(
    CHANNEL,
    options.kind ?? 'call_in',
    options.status ?? 'open',
    options.title ?? 'Seeded story title',
    options.useByAt ?? new Date(NOW.getTime() + 24 * HOUR_MS),
    options.id ?? 'story-1',
    options.createdAt ?? new Date(NOW.getTime() - 2 * HOUR_MS),
    options.updatedAt ?? new Date(NOW.getTime() - 2 * HOUR_MS),
  );
  if (options.materialVersion !== undefined) {
    story.materialVersion = options.materialVersion;
  }
  if (options.gatedVersion !== undefined) {
    story.gatedVersion = options.gatedVersion;
  }
  if (options.cooldownUntil !== undefined) {
    story.cooldownUntil = options.cooldownUntil;
  }
  if (options.airedAt !== undefined) story.airedAt = options.airedAt;
  if (options.qualityScore !== undefined) {
    story.qualityScore = options.qualityScore;
  }
  if (options.qualityVerdict !== undefined) {
    story.qualityVerdict = options.qualityVerdict;
  }
  return story;
}

interface StoryItemSeedOptions {
  storyId: string;
  item: ContentItem;
  id?: string;
  position?: number;
  suppressed?: boolean;
  sourceName?: string;
  addedAt?: Date;
  score?: number | null;
}

function makeStoryItem(options: StoryItemSeedOptions): StoryItem {
  const { item } = options;
  const storyItem = new StoryItem(
    CHANNEL,
    options.storyId,
    item.kind,
    item.itemId,
    item.source.kind,
    item.source.id,
    options.sourceName ?? 'Seed Source',
    item.title,
    item.url,
    item.publishedAt,
    storyItemPayloadFromContentItem(item),
    options.position ?? 0,
    options.id ?? `story-item-${item.itemId}`,
    options.addedAt ?? new Date(NOW.getTime() - HOUR_MS),
  );
  storyItem.author = item.author;
  storyItem.score = options.score ?? null;
  storyItem.suppressed = options.suppressed ?? false;
  return storyItem;
}

function cloneStory(story: Story): Story {
  const clone = new Story(
    story.channelId,
    story.kind,
    story.status,
    story.title,
    story.useByAt,
    story.id,
    story.createdAt,
    story.updatedAt,
  );
  clone.materialVersion = story.materialVersion;
  clone.gatedVersion = story.gatedVersion;
  clone.gateAttempts = story.gateAttempts;
  clone.qualityScore = story.qualityScore;
  clone.qualityVerdict = story.qualityVerdict;
  clone.qualityReason = story.qualityReason;
  clone.qualityReasonCodes = story.qualityReasonCodes;
  clone.reporterSuitable = story.reporterSuitable;
  clone.gatePromptVersion = story.gatePromptVersion;
  clone.gatedAt = story.gatedAt;
  clone.parkedReason = story.parkedReason;
  clone.heldBySlotId = story.heldBySlotId;
  clone.heldByClaimId = story.heldByClaimId;
  clone.heldAt = story.heldAt;
  clone.reporterPiece = story.reporterPiece;
  clone.airedSegmentId = story.airedSegmentId;
  clone.airedAt = story.airedAt;
  clone.cooldownUntil = story.cooldownUntil;
  clone.scriptRejectionCount = story.scriptRejectionCount;
  return clone;
}

function cloneStoryItem(storyItem: StoryItem): StoryItem {
  const clone = new StoryItem(
    storyItem.channelId,
    storyItem.storyId,
    storyItem.itemKind,
    storyItem.itemId,
    storyItem.sourceKind,
    storyItem.sourceId,
    storyItem.sourceName,
    storyItem.title,
    storyItem.url,
    storyItem.publishedAt,
    storyItem.payload,
    storyItem.position,
    storyItem.id,
    storyItem.addedAt,
  );
  clone.author = storyItem.author;
  clone.score = storyItem.score;
  clone.suppressed = storyItem.suppressed;
  return clone;
}

type Where = Record<string, unknown>;

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (condition === null) return value === null || value === undefined;
  if (condition instanceof Date) {
    return value instanceof Date && value.getTime() === condition.getTime();
  }
  if (
    typeof condition === 'object' &&
    condition !== null &&
    !Array.isArray(condition)
  ) {
    const query = condition as { $in?: unknown };
    if (query.$in !== undefined) {
      return (
        Array.isArray(query.$in) &&
        query.$in.some((entry) => matchesCondition(value, entry))
      );
    }
  }
  return value === condition;
}

function fieldOf(row: object, key: string): unknown {
  return (row as unknown as Record<string, unknown>)[key];
}

function matchesWhere(row: object, where?: Where): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, condition]) =>
    matchesCondition(fieldOf(row, key), condition),
  );
}

class FakeRepo<T extends object> {
  readonly find: jest.Mock<Promise<T[]>, [Where?, unknown?]>;

  constructor(private readonly rows: () => T[]) {
    this.find = jest.fn((where?: Where) =>
      Promise.resolve(this.rows().filter((row) => matchesWhere(row, where))),
    );
  }
}

interface FakeTx {
  getRepository: jest.Mock<unknown, [unknown]>;
  persist: jest.Mock<void, [unknown]>;
  flush: jest.Mock<Promise<void>, []>;
}

function createHarness(
  options: { seedStories?: Story[]; seedItems?: StoryItem[] } = {},
) {
  const store = {
    stories: [...(options.seedStories ?? [])],
    storyItems: [...(options.seedItems ?? [])],
  };
  let flushError: Error | null = null;
  let flushHook: (() => void) | null = null;
  const transactions: FakeTx[] = [];

  const storyRepo = new FakeRepo<Story>(() => store.stories);
  const storyItemRepo = new FakeRepo<StoryItem>(() => store.storyItems);

  const content = {
    listItemsForSources: jest.fn((): Promise<ContentItem[]> =>
      Promise.resolve([]),
    ),
    listSources: jest.fn((): Promise<ContentSource[]> =>
      Promise.resolve([
        contentSource(REDDIT_SOURCE, 'r/AskReddit'),
        contentSource(RSS_SOURCE, 'Example News'),
      ]),
    ),
  };

  const match = {
    recordEvidence: jest.fn(() => Promise.resolve(undefined)),
    listForVersion: jest.fn(() => Promise.resolve([] as StoryMatch[])),
  };

  const createTx = (): FakeTx => {
    const tx: FakeTx = {
      getRepository: jest.fn((schema: unknown): unknown => {
        if (schema === StorySchema) return storyRepo;
        if (schema === StoryItemSchema) return storyItemRepo;
        throw new Error('Unexpected repository requested in test');
      }),
      persist: jest.fn((entity: unknown): void => {
        if (entity instanceof Story) {
          store.stories.push(entity);
          return;
        }
        if (entity instanceof StoryItem) {
          store.storyItems.push(entity);
          return;
        }
        throw new Error('Unexpected entity persisted in test');
      }),
      flush: jest.fn((): Promise<void> => {
        flushHook?.();
        if (flushError !== null) return Promise.reject(flushError);
        return Promise.resolve();
      }),
    };
    return tx;
  };

  const em = {
    transactional: jest.fn(
      async (callback: (tx: FakeTx) => Promise<unknown>): Promise<unknown> => {
        const storiesBefore = store.stories.map(cloneStory);
        const itemsBefore = store.storyItems.map(cloneStoryItem);
        const tx = createTx();
        transactions.push(tx);
        try {
          return await callback(tx);
        } catch (error) {
          store.stories.splice(0, store.stories.length, ...storiesBefore);
          store.storyItems.splice(0, store.storyItems.length, ...itemsBefore);
          throw error;
        }
      },
    ),
  };

  return {
    store,
    content,
    match,
    em,
    transactions,
    setFlushError(error: Error | null): void {
      flushError = error;
    },
    setFlushHook(hook: (() => void) | null): void {
      flushHook = hook;
    },
  };
}

type Harness = ReturnType<typeof createHarness>;

async function createService(
  harness: Harness,
  withMatchService = true,
): Promise<StoryPrepService> {
  const providers: Provider[] = [
    StoryPrepService,
    { provide: EntityManager, useValue: harness.em },
    { provide: ContentContract, useValue: harness.content },
  ];
  if (withMatchService) {
    providers.push({ provide: StoryMatchService, useValue: harness.match });
  }
  const moduleRef = await Test.createTestingModule({ providers }).compile();
  return moduleRef.get(StoryPrepService);
}

function seedOpenStoryWithItem(
  harness: Harness,
  story: Story,
  item: ContentItem,
  options: Omit<StoryItemSeedOptions, 'storyId' | 'item'> = {},
): StoryItem {
  const storyItem = makeStoryItem({ storyId: story.id, item, ...options });
  harness.store.stories.push(story);
  harness.store.storyItems.push(storyItem);
  return storyItem;
}

describe('StoryPrepService', () => {
  it('creates an open call_in story with a complete snapshot from a new Reddit item', async () => {
    const harness = createHarness();
    const item = redditItem({
      itemId: 'post-new',
      title: 'A fresh call-in story',
      url: 'https://www.reddit.com/r/example/comments/postnew/fresh/',
      publishedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      body: 'Complete body text for the new story.',
      author: 'poster-one',
    });
    harness.content.listItemsForSources.mockResolvedValue([item]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result).toEqual({
      itemsScanned: 1,
      itemsSkipped: 0,
      itemsIncluded: 1,
      itemsSuppressed: 0,
      storiesCreated: 1,
      storiesReopened: 0,
      matchesRecorded: 0,
      negativeComparisonsRecorded: 0,
      cachedComparisonsReused: 0,
    });
    expect(harness.store.stories).toHaveLength(1);
    const story = harness.store.stories[0];
    expect(story.channelId).toBe(CHANNEL);
    expect(story.kind).toBe('call_in');
    expect(story.status).toBe('open');
    expect(story.title).toBe('A fresh call-in story');
    expect(story.materialVersion).toBe(1);
    expect(story.gatedVersion).toBe(0);
    expect(story.useByAt).toEqual(expectedUseBy('call_in', item.publishedAt));
    expect(story.createdAt).toEqual(NOW);
    expect(story.updatedAt).toEqual(NOW);

    expect(harness.store.storyItems).toHaveLength(1);
    const stored = harness.store.storyItems[0];
    expect(stored.channelId).toBe(CHANNEL);
    expect(stored.storyId).toBe(story.id);
    expect(stored.itemKind).toBe('reddit_post');
    expect(stored.itemId).toBe('post-new');
    expect(stored.sourceKind).toBe('reddit');
    expect(stored.sourceId).toBe('sub-1');
    expect(stored.sourceName).toBe('r/AskReddit');
    expect(stored.title).toBe(item.title);
    expect(stored.url).toBe(item.url);
    expect(stored.author).toBe('poster-one');
    expect(stored.score).toBeNull();
    expect(stored.publishedAt).toEqual(item.publishedAt);
    expect(stored.payload).toEqual(storyItemPayloadFromContentItem(item));
    expect(stored.suppressed).toBe(false);
    expect(stored.position).toBe(0);
    expect(stored.addedAt).toEqual(NOW);
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
  });

  it('dedupes sources and asks content for items in the seven-day raw window', async () => {
    const harness = createHarness();
    const service = await createService(harness);
    const sources: SourceRef[] = [
      REDDIT_SOURCE,
      RSS_SOURCE,
      { ...REDDIT_SOURCE },
      { kind: 'rss', id: 'feed-1' },
    ];

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources },
      NOW,
    );

    expect(harness.content.listItemsForSources).toHaveBeenCalledTimes(1);
    expect(harness.content.listItemsForSources).toHaveBeenCalledWith(
      [REDDIT_SOURCE, RSS_SOURCE],
      new Date(NOW.getTime() - STORY_RAW_WINDOW_DAYS * DAY_MS),
    );
    expect(harness.content.listSources).toHaveBeenCalledTimes(1);
    expect(result).toEqual(EMPTY_RESULT);
    expect(harness.store.stories).toHaveLength(0);
    expect(harness.store.storyItems).toHaveLength(0);
  });

  it('creates a news_roundup story from an RSS item with the RSS snapshot payload', async () => {
    const harness = createHarness();
    const item = rssItem({
      itemId: 'article-1',
      title: 'A fresh news story',
      url: 'https://news.example.com/story/fresh',
      publishedAt: new Date(NOW.getTime() - 3 * HOUR_MS),
      summary: 'Article summary',
      content: 'Full article content',
      publication: 'Example News',
      author: null,
    });
    harness.content.listItemsForSources.mockResolvedValue([item]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [RSS_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    const story = harness.store.stories[0];
    expect(story.kind).toBe('news_roundup');
    expect(story.status).toBe('open');
    expect(story.materialVersion).toBe(1);
    expect(story.gatedVersion).toBe(0);
    expect(story.useByAt).toEqual(
      expectedUseBy('news_roundup', item.publishedAt),
    );
    expect(story.createdAt).toEqual(NOW);
    expect(story.updatedAt).toEqual(NOW);

    const stored = harness.store.storyItems[0];
    expect(stored.itemKind).toBe('rss_article');
    expect(stored.sourceKind).toBe('rss');
    expect(stored.sourceId).toBe('feed-1');
    expect(stored.sourceName).toBe('Example News');
    expect(stored.author).toBeNull();
    expect(stored.score).toBeNull();
    expect(stored.payload).toEqual({
      summary: 'Article summary',
      content: 'Full article content',
      publication: 'Example News',
      link: 'https://news.example.com/story/fresh',
      linkSnapshot: null,
      media: [],
    });
    expect(stored.position).toBe(0);
    expect(stored.storyId).toBe(story.id);
  });

  it('joins an open story on a canonical URL match and bumps the material version', async () => {
    const harness = createHarness();
    const oldPublished = new Date(NOW.getTime() - 10 * HOUR_MS);
    const story = makeStory({
      id: 'story-open',
      status: 'open',
      title: 'Existing call-in title',
      materialVersion: 1,
      gatedVersion: 0,
      useByAt: expectedUseBy('call_in', oldPublished),
      updatedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const existingItem = redditItem({
      itemId: 'seed-post',
      title: 'Existing title',
      url: 'https://www.reddit.com/r/example/comments/seedpost/same-post/?utm_source=seed',
      publishedAt: oldPublished,
      body: 'Existing complete body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem, {
      id: 'story-item-seed',
      position: 0,
    });
    const incomingPublished = new Date(NOW.getTime() - HOUR_MS);
    const incoming = redditItem({
      itemId: 'incoming-post',
      title: 'Incoming title',
      url: 'https://www.reddit.com/r/example/comments/seedpost/same-post#section',
      publishedAt: incomingPublished,
      body: 'Incoming complete body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.storiesReopened).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.status).toBe('open');
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(0);
    expect(story.title).toBe('Existing call-in title');
    expect(story.useByAt).toEqual(expectedUseBy('call_in', incomingPublished));
    expect(story.updatedAt).toEqual(NOW);
    expect(harness.store.storyItems).toHaveLength(2);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-post',
    );
    expect(added).toBeDefined();
    expect(added?.storyId).toBe('story-open');
    expect(added?.position).toBe(1);
    expect(added?.suppressed).toBe(false);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      {
        leftKind: 'reddit_post',
        leftItemId: 'incoming-post',
        rightKind: 'reddit_post',
        rightItemId: 'seed-post',
        method: 'exact',
        methodVersion: GROUPING_METHOD_VERSION,
        score: 1,
        sameStory: true,
      },
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on a shared Reddit target id when canonical URLs differ', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-target', title: 'Target story' });
    const existingItem = redditItem({
      itemId: 'seed-target',
      title: 'Target seed post',
      url: 'https://www.reddit.com/r/example/comments/abc123/target-thread/',
      body: 'Seed target body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-target',
      title: 'A short link post',
      url: 'https://redd.it/abc123',
      body: 'A different body from the seed.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-target',
        rightItemId: 'seed-target',
        method: 'exact',
        score: 1,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on the normalized full item text hash', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-text', title: 'Text story' });
    const existingItem = redditItem({
      itemId: 'seed-text',
      title: 'Shared topic title',
      url: 'https://www.reddit.com/r/example/comments/seedtext/topic/',
      body: 'Shared body with punctuation.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-text',
      title: 'shared TOPIC title!!',
      url: 'https://www.reddit.com/r/example/comments/incomingtext/topic/',
      body: '  shared body with punctuation... ',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-text',
        rightItemId: 'seed-text',
        method: 'exact',
        score: 1,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on exact stored image evidence', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-image', title: 'Image story' });
    const sha = 'a'.repeat(64);
    const existingItem = redditItem({
      itemId: 'seed-image',
      title: 'Seed image post',
      body: 'Seed text unrelated to the incoming item.',
      media: [
        makeMedia({
          id: 'seed-media',
          sha256: sha,
          storedPath: 'reddit/images/a.jpg',
          perceptualHash: fixtureFingerprint('landscape-resized.jpg'),
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-image',
      title: 'Different image title',
      body: 'Different text with no shared wording at all.',
      media: [
        makeMedia({
          id: 'incoming-media',
          sha256: sha,
          storedPath: 'reddit/images/a-copy.jpg',
          sourceUrl: 'https://i.redd.it/copy.jpg',
          perceptualHash: fixtureFingerprint('landscape.png'),
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-image',
        rightItemId: 'seed-image',
        method: 'image',
        score: 1,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on perceptual image evidence for a resized copy without an exact hash match', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-perceptual',
      title: 'Perceptual story',
    });
    const original = fixtureFingerprint('landscape.png');
    const resized = fixtureFingerprint('landscape-resized.jpg');
    const existingItem = redditItem({
      itemId: 'seed-perceptual',
      title: 'Original landscape photograph',
      url: 'https://www.reddit.com/r/pics/comments/seedperceptual/landscape/',
      body: 'Original post body about a coastal sunset with a lighthouse.',
      media: [
        makeMedia({
          id: 'seed-perceptual-media',
          sha256: 'a'.repeat(64),
          storedPath: 'reddit/images/original.png',
          sourceUrl: 'https://i.redd.it/original.png',
          perceptualHash: original,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-perceptual',
      title: 'A much later different headline about mountains',
      url: 'https://www.reddit.com/r/pics/comments/incomingperceptual/other/',
      body: 'Totally unrelated wording from another person at another time.',
      media: [
        makeMedia({
          id: 'incoming-perceptual-media',
          sha256: 'b'.repeat(64),
          storedPath: 'reddit/images/resized.jpg',
          sourceUrl: 'https://i.redd.it/resized.jpg',
          perceptualHash: resized,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-perceptual',
        rightItemId: 'seed-perceptual',
        method: 'image',
        methodVersion: GROUPING_METHOD_VERSION,
        score: 0.921875,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
    const stored = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-perceptual',
    );
    expect(stored?.payload).toMatchObject({
      media: [{ perceptualHash: resized }],
    });
  });

  it('keeps unrelated perceptual images beyond the cutoff in separate stories', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-unrelated',
      title: 'Unrelated story',
    });
    const seed = redditItem({
      itemId: 'seed-unrelated',
      title: 'Coastal sunset from the cliff path',
      url: 'https://www.reddit.com/r/pics/comments/seedunrelated/coast/',
      body: 'The sun went down behind the harbour and a lighthouse.',
      media: [
        makeMedia({
          id: 'seed-unrelated-media',
          sha256: 'c'.repeat(64),
          storedPath: 'reddit/images/landscape.png',
          sourceUrl: 'https://i.redd.it/landscape.png',
          perceptualHash: fixtureFingerprint('landscape.png'),
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'incoming-unrelated',
      title: 'Bright geometric mural unveiled downtown',
      url: 'https://www.reddit.com/r/pics/comments/incomingunrelated/mural/',
      body: 'Rows of painted circles and squares cover the new station wall.',
      media: [
        makeMedia({
          id: 'incoming-unrelated-media',
          sha256: 'd'.repeat(64),
          storedPath: 'reddit/images/unrelated.png',
          sourceUrl: 'https://i.redd.it/unrelated.png',
          perceptualHash: fixtureFingerprint('unrelated.png'),
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'image',
        methodVersion: GROUPING_METHOD_VERSION,
        score: null,
        sameStory: false,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on real OCR text from differently rendered screenshots and snapshots OCR fields', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-ocr', title: 'Screenshot story' });
    const light = await fixtureOcr('headline-light.png');
    const dark = await fixtureOcr('headline-dark-cropped.jpg');
    const existingItem = redditItem({
      itemId: 'seed-ocr',
      title: 'Original screenshot post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-ocr-media',
          sha256: '1'.repeat(64),
          storedPath: 'reddit/images/ocr-light.png',
          sourceUrl: 'https://i.redd.it/ocr-light.png',
          ocrText: light.text,
          ocrConfidence: light.confidence,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-ocr',
      title: 'Screenshot reposted elsewhere',
      body: 'Different caption wording entirely.',
      media: [
        makeMedia({
          id: 'incoming-ocr-media',
          sha256: '2'.repeat(64),
          storedPath: 'reddit/images/ocr-dark.jpg',
          sourceUrl: 'https://i.redd.it/ocr-dark.jpg',
          ocrText: dark.text,
          ocrConfidence: dark.confidence,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(result.negativeComparisonsRecorded).toBe(0);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-ocr',
        rightItemId: 'seed-ocr',
        method: 'image',
        methodVersion: GROUPING_METHOD_VERSION,
        score: 1,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
    const stored = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-ocr',
    );
    expect(stored?.payload).toMatchObject({
      media: [{ ocrText: dark.text, ocrConfidence: dark.confidence }],
    });
  });

  it('keeps unrelated OCR text in a separate story with negative evidence', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-ocr-other',
      title: 'Screenshot story',
    });
    const light = await fixtureOcr('headline-light.png');
    const other = await fixtureOcr('other-headline.png');
    const existingItem = redditItem({
      itemId: 'seed-ocr-other',
      title: 'Original screenshot post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-ocr-other-media',
          sha256: '3'.repeat(64),
          storedPath: 'reddit/images/ocr-other-seed.png',
          sourceUrl: 'https://i.redd.it/ocr-other-seed.png',
          ocrText: light.text,
          ocrConfidence: light.confidence,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-ocr-other',
      title: 'Unrelated screenshot post',
      body: 'Different caption wording entirely.',
      media: [
        makeMedia({
          id: 'incoming-ocr-other-media',
          sha256: '4'.repeat(64),
          storedPath: 'reddit/images/ocr-other.png',
          sourceUrl: 'https://i.redd.it/ocr-other.png',
          ocrText: other.text,
          ocrConfidence: other.confidence,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    for (const call of harness.match.recordEvidence.mock.calls as unknown[][]) {
      const recorded = call[0] as Record<string, unknown>;
      expect(recorded).toMatchObject({
        sameStory: false,
        methodVersion: GROUPING_METHOD_VERSION,
        score: null,
      });
    }
    const incomingStory = harness.store.stories.find((entry) =>
      harness.store.storyItems.some(
        (item) =>
          item.storyId === entry.id && item.itemId === 'incoming-ocr-other',
      ),
    );
    expect(incomingStory?.id).not.toBe(story.id);
    const stored = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-ocr-other',
    );
    expect(stored?.payload).toMatchObject({
      media: [{ ocrText: other.text, ocrConfidence: other.confidence }],
    });
  });

  it('joins on verified local-feature evidence for a sharply rotated cropped copy and ignores v3 cache rows', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-local-features',
      title: 'Local feature story',
    });
    const scene = await fixtureLocalFeatures('scene.png');
    const croppedRotated = await fixtureLocalFeatures(
      'scene-cropped-rotated.jpg',
    );
    const existingItem = redditItem({
      itemId: 'seed-local',
      title: 'Original market illustration post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-local-media',
          sha256: '7'.repeat(64),
          storedPath: 'reddit/images/local-scene.png',
          sourceUrl: 'https://i.redd.it/local-scene.png',
          perceptualHash: null,
          ocrText: null,
          ocrConfidence: null,
          localFeatures: scene,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-local',
      title: 'Market picture shared with a different headline',
      body: 'Different caption wording entirely.',
      media: [
        makeMedia({
          id: 'incoming-local-media',
          sha256: '8'.repeat(64),
          storedPath: 'reddit/images/local-crop-rotated.jpg',
          sourceUrl: 'https://i.redd.it/local-crop-rotated.jpg',
          perceptualHash: null,
          ocrText: null,
          ocrConfidence: null,
          localFeatures: croppedRotated,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue(
      (['exact', 'image', 'minhash', 'simhash'] as const).map(
        (method) =>
          new StoryMatch(
            pairKey(
              { kind: 'reddit_post', itemId: 'incoming-local' },
              { kind: 'reddit_post', itemId: 'seed-local' },
            ),
            'reddit_post',
            'incoming-local',
            'reddit_post',
            'seed-local',
            method,
            null,
            false,
            'v3',
            NOW,
            `v3-negative-${method}`,
          ),
      ),
    );
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(result.negativeComparisonsRecorded).toBe(0);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.listForVersion).toHaveBeenCalledWith(
      'v4',
      expect.objectContaining({ em: harness.transactions[0] }),
    );
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    const calls = harness.match.recordEvidence.mock.calls as unknown[][];
    const recorded = calls[0][0] as Record<string, unknown>;
    expect(recorded).toMatchObject({
      leftItemId: 'incoming-local',
      rightItemId: 'seed-local',
      method: 'image',
      methodVersion: 'v4',
      sameStory: true,
    });
    expect(typeof recorded.score).toBe('number');
    expect(Number(recorded.score)).toBeGreaterThan(0);
    expect(Number(recorded.score)).toBeLessThanOrEqual(1);
    const stored = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-local',
    );
    expect(stored?.payload).toMatchObject({
      media: [{ localFeatures: croppedRotated }],
    });
  });

  it('keeps unrelated local-feature images in separate stories with v4 negative evidence', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-local-unrelated',
      title: 'Local feature unrelated story',
    });
    const scene = await fixtureLocalFeatures('scene.png');
    const unrelated = await fixtureLocalFeatures('unrelated.png');
    const existingItem = redditItem({
      itemId: 'seed-local-other',
      title: 'Original market illustration post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-local-other-media',
          sha256: '9'.repeat(64),
          storedPath: 'reddit/images/local-other-scene.png',
          sourceUrl: 'https://i.redd.it/local-other-scene.png',
          perceptualHash: null,
          ocrText: null,
          ocrConfidence: null,
          localFeatures: scene,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-local-other',
      title: 'Museum gallery opening announcement',
      body: 'Different caption wording entirely.',
      media: [
        makeMedia({
          id: 'incoming-local-other-media',
          sha256: '0'.repeat(64),
          storedPath: 'reddit/images/local-unrelated.png',
          sourceUrl: 'https://i.redd.it/local-unrelated.png',
          perceptualHash: null,
          ocrText: null,
          ocrConfidence: null,
          localFeatures: unrelated,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    for (const call of harness.match.recordEvidence.mock.calls as unknown[][]) {
      expect(call[0]).toMatchObject({
        leftItemId: 'incoming-local-other',
        rightItemId: 'seed-local-other',
        methodVersion: 'v4',
        score: null,
        sameStory: false,
      });
    }
    const incomingStory = harness.store.stories.find((entry) =>
      harness.store.storyItems.some(
        (item) =>
          item.storyId === entry.id && item.itemId === 'incoming-local-other',
      ),
    );
    expect(incomingStory?.id).not.toBe(story.id);
    const stored = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-local-other',
    );
    expect(stored?.payload).toMatchObject({
      media: [{ localFeatures: unrelated }],
    });
  });

  it('records OCR text evidence ahead of local-feature evidence for the same pair', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-local-ocr-priority',
      title: 'Local OCR priority story',
    });
    const scene = await fixtureLocalFeatures('scene.png');
    const rotated = await fixtureLocalFeatures('scene-rotated.png');
    const light = await fixtureOcr('headline-light.png');
    const existingItem = redditItem({
      itemId: 'seed-local-ocr-priority',
      title: 'Original market illustration post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-local-ocr-priority-media',
          sha256: '1'.repeat(64),
          storedPath: 'reddit/images/local-ocr-priority-seed.png',
          sourceUrl: 'https://i.redd.it/local-ocr-priority-seed.png',
          perceptualHash: null,
          ocrText: light.text,
          ocrConfidence: light.confidence,
          localFeatures: scene,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-local-ocr-priority',
      title: 'Different headline about mountains',
      body: 'Totally unrelated wording from another person.',
      media: [
        makeMedia({
          id: 'incoming-local-ocr-priority-media',
          sha256: '2'.repeat(64),
          storedPath: 'reddit/images/local-ocr-priority-rotated.png',
          sourceUrl: 'https://i.redd.it/local-ocr-priority-rotated.png',
          perceptualHash: null,
          ocrText: light.text,
          ocrConfidence: light.confidence,
          localFeatures: rotated,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-local-ocr-priority',
        rightItemId: 'seed-local-ocr-priority',
        method: 'image',
        methodVersion: 'v4',
        score: 1,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('records perceptual-hash evidence ahead of local-feature evidence for the same pair', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-local-perceptual-priority',
      title: 'Local perceptual priority story',
    });
    const scene = await fixtureLocalFeatures('scene.png');
    const rotated = await fixtureLocalFeatures('scene-rotated.png');
    const existingItem = redditItem({
      itemId: 'seed-local-perceptual-priority',
      title: 'Original market illustration post',
      body: 'Original caption words with no overlap.',
      media: [
        makeMedia({
          id: 'seed-local-perceptual-priority-media',
          sha256: '3'.repeat(64),
          storedPath: 'reddit/images/local-perceptual-priority-seed.png',
          sourceUrl: 'https://i.redd.it/local-perceptual-priority-seed.png',
          perceptualHash: fixtureFingerprint('landscape.png'),
          ocrText: null,
          ocrConfidence: null,
          localFeatures: scene,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-local-perceptual-priority',
      title: 'Different headline about mountains',
      body: 'Totally unrelated wording from another person.',
      media: [
        makeMedia({
          id: 'incoming-local-perceptual-priority-media',
          sha256: '4'.repeat(64),
          storedPath: 'reddit/images/local-perceptual-priority-rotated.png',
          sourceUrl: 'https://i.redd.it/local-perceptual-priority-rotated.png',
          perceptualHash: fixtureFingerprint('landscape-resized.jpg'),
          ocrText: null,
          ocrConfidence: null,
          localFeatures: rotated,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-local-perceptual-priority',
        rightItemId: 'seed-local-perceptual-priority',
        method: 'image',
        methodVersion: 'v4',
        score: 0.921875,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('records perceptual evidence ahead of higher-scoring OCR text for the same pair', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-ocr-priority',
      title: 'Priority story',
    });
    const light = await fixtureOcr('headline-light.png');
    const original = fixtureFingerprint('landscape.png');
    const resized = fixtureFingerprint('landscape-resized.jpg');
    const existingItem = redditItem({
      itemId: 'seed-ocr-priority',
      title: 'Original landscape photograph',
      body: 'Original post body about a coastal sunset.',
      media: [
        makeMedia({
          id: 'seed-ocr-priority-media',
          sha256: '5'.repeat(64),
          storedPath: 'reddit/images/priority-original.png',
          sourceUrl: 'https://i.redd.it/priority-original.png',
          perceptualHash: original,
          ocrText: light.text,
          ocrConfidence: 0.96,
        }),
      ],
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-ocr-priority',
      title: 'Different headline about mountains',
      body: 'Totally unrelated wording from another person.',
      media: [
        makeMedia({
          id: 'incoming-ocr-priority-media',
          sha256: '6'.repeat(64),
          storedPath: 'reddit/images/priority-resized.jpg',
          sourceUrl: 'https://i.redd.it/priority-resized.jpg',
          perceptualHash: resized,
          ocrText: light.text,
          ocrConfidence: 0.96,
        }),
      ],
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-ocr-priority',
        rightItemId: 'seed-ocr-priority',
        method: 'image',
        methodVersion: GROUPING_METHOD_VERSION,
        score: 0.921875,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('joins on a verified near-duplicate of the complete material', async () => {
    const harness = createHarness();
    const words = Array.from({ length: 80 }, (_, index) => `topic${index}`);
    const edited = [...words];
    edited[40] = 'replacement';
    const title = 'Near duplicate topic';
    const existingItem = redditItem({
      itemId: 'seed-near',
      title,
      body: words.join(' '),
    });
    const incoming = redditItem({
      itemId: 'incoming-near',
      title,
      body: edited.join(' '),
    });
    const expected = minhashNearDuplicate(
      wordShingles(itemText(existingItem)),
      wordShingles(itemText(incoming)),
    );
    expect(expected.verified).toBe(true);
    const story = makeStory({ id: 'story-near', title: 'Near story' });
    seedOpenStoryWithItem(harness, story, existingItem);
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-near',
        rightItemId: 'seed-near',
        method: 'minhash',
        methodVersion: GROUPING_METHOD_VERSION,
        score: expect.closeTo(expected.jaccard, 10) as number,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('keeps unrelated new items in separate stories', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-existing',
      title: 'Existing story',
      updatedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const existingItem = redditItem({
      itemId: 'seed-unrelated',
      title: 'Existing story title',
      body: Array.from({ length: 80 }, (_, index) => `existing${index}`).join(
        ' ',
      ),
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-unrelated',
      title: 'A completely separate story',
      body: Array.from({ length: 80 }, (_, index) => `incoming${index}`).join(
        ' ',
      ),
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.itemsSuppressed).toBe(0);
    expect(result.matchesRecorded).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(harness.store.stories[0]).toBe(story);
    expect(story.materialVersion).toBe(1);
    expect(story.status).toBe('open');
    expect(story.updatedAt).toEqual(new Date(NOW.getTime() - HOUR_MS));
    const created = harness.store.stories[1];
    expect(created.id).not.toBe(story.id);
    expect(created.title).toBe('A completely separate story');
    expect(created.materialVersion).toBe(1);
    expect(harness.store.storyItems).toHaveLength(2);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    for (const [recorded, options] of harness.match.recordEvidence.mock
      .calls as unknown[][]) {
      expect(recorded).toMatchObject({
        sameStory: false,
        methodVersion: GROUPING_METHOD_VERSION,
        score: null,
      });
      expect(options).toEqual({ em: harness.transactions[0], now: NOW });
    }
  });

  it('never compares or joins across story kinds even with identical URL and text', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-callin', title: 'Call-in story' });
    const sharedUrl = 'https://example.com/shared-link';
    const existingItem = redditItem({
      itemId: 'seed-kind',
      title: 'Shared title',
      url: sharedUrl,
      body: 'Shared summary\nShared content\nShared publication',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = rssItem({
      itemId: 'incoming-kind',
      title: 'Shared title',
      url: sharedUrl,
      summary: 'Shared summary',
      content: 'Shared content',
      publication: 'Shared publication',
    });
    expect(itemText(incoming)).toBe(itemText(existingItem));
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE, RSS_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    const created = harness.store.stories.find(
      (candidate) => candidate.id !== story.id,
    );
    expect(created?.kind).toBe('news_roundup');
    expect(created?.status).toBe('open');
    expect(harness.store.storyItems).toHaveLength(2);
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
  });

  it('reopens an approved story, increments materialVersion and keeps gatedVersion', async () => {
    const harness = createHarness();
    const oldPublished = new Date(NOW.getTime() - 12 * HOUR_MS);
    const story = makeStory({
      id: 'story-approved',
      status: 'approved',
      title: 'Approved call-in title',
      materialVersion: 2,
      gatedVersion: 2,
      useByAt: expectedUseBy('call_in', oldPublished),
      updatedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      qualityScore: 77,
      qualityVerdict: 'good',
    });
    const existingItem = redditItem({
      itemId: 'seed-approved',
      title: 'Approved seed title',
      url: 'https://example.com/approved-story',
      publishedAt: oldPublished,
      body: 'Approved seed body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem, {
      id: 'story-item-approved',
      position: 0,
    });
    const incomingPublished = new Date(NOW.getTime() - HOUR_MS);
    const incoming = redditItem({
      itemId: 'incoming-approved',
      title: 'New material for the approved story',
      url: 'https://example.com/approved-story?utm_source=incoming',
      publishedAt: incomingPublished,
      body: 'Brand new complete body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.storiesReopened).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(story.status).toBe('open');
    expect(story.materialVersion).toBe(3);
    expect(story.gatedVersion).toBe(2);
    expect(story.title).toBe('Approved call-in title');
    expect(story.qualityScore).toBe(77);
    expect(story.qualityVerdict).toBe('good');
    expect(story.useByAt).toEqual(expectedUseBy('call_in', incomingPublished));
    expect(story.updatedAt).toEqual(NOW);
    expect(harness.store.storyItems).toHaveLength(2);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-approved',
    );
    expect(added?.position).toBe(1);
    expect(added?.suppressed).toBe(false);
  });

  it('suppresses a match against a held story without bumping versions or status', async () => {
    const harness = createHarness();
    const oldUseBy = new Date(NOW.getTime() + 30 * HOUR_MS);
    const oldUpdatedAt = new Date(NOW.getTime() - 2 * HOUR_MS);
    const story = makeStory({
      id: 'story-held',
      status: 'held',
      title: 'Held call-in title',
      materialVersion: 2,
      gatedVersion: 2,
      useByAt: oldUseBy,
      updatedAt: oldUpdatedAt,
    });
    const existingItem = redditItem({
      itemId: 'seed-held',
      title: 'Held seed title',
      url: 'https://example.com/held-story',
      body: 'Held seed body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem, {
      id: 'story-item-held',
      position: 0,
    });
    const incoming = redditItem({
      itemId: 'incoming-held',
      title: 'Duplicate of held story',
      url: 'https://example.com/held-story?utm_medium=copy',
      body: 'Held duplicate body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(0);
    expect(result.itemsSuppressed).toBe(1);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    expect(story.status).toBe('held');
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(2);
    expect(story.useByAt).toEqual(oldUseBy);
    expect(story.updatedAt).toEqual(oldUpdatedAt);
    expect(harness.store.storyItems).toHaveLength(2);
    const suppressed = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-held',
    );
    expect(suppressed?.storyId).toBe('story-held');
    expect(suppressed?.suppressed).toBe(true);
    expect(suppressed?.position).toBe(1);
    expect(suppressed?.payload).toEqual(
      storyItemPayloadFromContentItem(incoming),
    );
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-held',
        rightItemId: 'seed-held',
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('suppresses a match against an aired story inside cooldown', async () => {
    const harness = createHarness();
    const oldUseBy = new Date(NOW.getTime() + 20 * HOUR_MS);
    const oldUpdatedAt = new Date(NOW.getTime() - 3 * HOUR_MS);
    const airedAt = new Date(NOW.getTime() - 2 * HOUR_MS);
    const cooldownUntil = new Date(NOW.getTime() + 70 * HOUR_MS);
    const story = makeStory({
      id: 'story-aired',
      status: 'aired',
      title: 'Aired call-in title',
      materialVersion: 2,
      gatedVersion: 2,
      useByAt: oldUseBy,
      updatedAt: oldUpdatedAt,
      airedAt,
      cooldownUntil,
    });
    const existingItem = redditItem({
      itemId: 'seed-aired',
      title: 'Aired seed title',
      url: 'https://example.com/aired-story',
      body: 'Aired seed body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem, {
      id: 'story-item-aired',
      position: 0,
    });
    const incoming = redditItem({
      itemId: 'incoming-aired',
      title: 'Duplicate of aired story',
      url: 'https://example.com/aired-story',
      body: 'Aired duplicate body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(0);
    expect(result.itemsSuppressed).toBe(1);
    expect(story.status).toBe('aired');
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(2);
    expect(story.useByAt).toEqual(oldUseBy);
    expect(story.updatedAt).toEqual(oldUpdatedAt);
    expect(story.cooldownUntil).toEqual(cooldownUntil);
    expect(story.airedAt).toEqual(airedAt);
    const suppressed = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-aired',
    );
    expect(suppressed?.storyId).toBe('story-aired');
    expect(suppressed?.suppressed).toBe(true);
    expect(suppressed?.position).toBe(1);
  });

  it('makes a new story once an aired story cooldown has expired', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-expired',
      status: 'aired',
      title: 'Air-ed out story',
      materialVersion: 1,
      gatedVersion: 1,
      airedAt: new Date(NOW.getTime() - 80 * HOUR_MS),
      cooldownUntil: NOW,
      useByAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const existingItem = redditItem({
      itemId: 'seed-expired',
      title: 'Expired story title',
      url: 'https://example.com/expired-story',
      body: 'Expired story body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem, {
      id: 'story-item-expired',
      position: 0,
    });
    const incoming = redditItem({
      itemId: 'incoming-expired',
      title: 'Fresh take on the old story',
      url: 'https://example.com/expired-story',
      body: 'Fresh new body for a new story.',
      publishedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.itemsSuppressed).toBe(0);
    expect(result.matchesRecorded).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.status).toBe('aired');
    expect(story.materialVersion).toBe(1);
    const created = harness.store.stories.find(
      (candidate) => candidate.id !== 'story-expired',
    );
    expect(created?.status).toBe('open');
    expect(created?.title).toBe('Fresh take on the old story');
    expect(created?.materialVersion).toBe(1);
    expect(created?.gatedVersion).toBe(0);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-expired',
    );
    expect(added?.storyId).toBe(created?.id);
    expect(added?.suppressed).toBe(false);
    expect(added?.position).toBe(0);
  });

  it('skips raw items already present in this channel story_item rows in any status', async () => {
    const harness = createHarness();
    const parkedStory = makeStory({
      id: 'story-parked',
      status: 'parked',
      materialVersion: 1,
      gatedVersion: 0,
    });
    const knownItem = redditItem({
      itemId: 'known-raw',
      title: 'Known raw item',
      url: 'https://example.com/known-raw',
      body: 'Known raw body.',
    });
    seedOpenStoryWithItem(harness, parkedStory, knownItem, {
      id: 'story-item-known',
    });
    const heldStory = makeStory({
      id: 'story-held-known',
      status: 'held',
      title: 'Held known story',
    });
    const knownSuppressed = redditItem({
      itemId: 'known-suppressed',
      title: 'Known suppressed item',
      url: 'https://example.com/known-suppressed',
      body: 'Known suppressed body.',
    });
    seedOpenStoryWithItem(harness, heldStory, knownSuppressed, {
      id: 'story-item-known-suppressed',
      suppressed: true,
    });
    const fresh = redditItem({
      itemId: 'brand-new',
      title: 'Unseen story item',
      url: 'https://example.com/brand-new',
      body: 'Unseen story body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([
      knownItem,
      knownSuppressed,
      fresh,
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.itemsScanned).toBe(3);
    expect(result.itemsSkipped).toBe(2);
    expect(result.itemsIncluded).toBe(1);
    expect(result.storiesCreated).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(harness.store.storyItems).toHaveLength(3);
    expect(
      harness.store.storyItems.filter((item) => item.itemId === 'known-raw'),
    ).toHaveLength(1);
    expect(
      harness.store.storyItems.filter(
        (item) => item.itemId === 'known-suppressed',
      ),
    ).toHaveLength(1);
    expect(parkedStory.materialVersion).toBe(1);
    expect(parkedStory.status).toBe('parked');
    expect(heldStory.materialVersion).toBe(1);
    expect(heldStory.status).toBe('held');
    expect(heldStory.updatedAt).toEqual(new Date(NOW.getTime() - 2 * HOUR_MS));
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
  });

  it('advances useByAt to the newest material window and never moves it backwards', async () => {
    const harness = createHarness();
    const oldUpdatedAt = new Date(NOW.getTime() - 5 * HOUR_MS);
    const advanceStory = makeStory({
      id: 'story-advance',
      title: 'Advance story',
      useByAt: new Date(NOW.getTime() + 10 * HOUR_MS),
      updatedAt: oldUpdatedAt,
    });
    const advanceSeed = redditItem({
      itemId: 'seed-advance',
      title: 'Advance seed',
      url: 'https://example.com/advance-story',
      body: 'Advance seed body.',
    });
    seedOpenStoryWithItem(harness, advanceStory, advanceSeed);
    const farUseBy = new Date(NOW.getTime() + 500 * HOUR_MS);
    const frozenStory = makeStory({
      id: 'story-frozen',
      title: 'Frozen use-by story',
      useByAt: farUseBy,
      updatedAt: oldUpdatedAt,
    });
    const frozenSeed = redditItem({
      itemId: 'seed-frozen',
      title: 'Frozen seed',
      url: 'https://example.com/frozen-story',
      body: 'Frozen seed body.',
    });
    seedOpenStoryWithItem(harness, frozenStory, frozenSeed);
    const freshIncoming = redditItem({
      itemId: 'incoming-advance',
      title: 'Fresh advance item',
      url: 'https://example.com/advance-story',
      body: 'Fresh advance body.',
      publishedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const oldIncoming = redditItem({
      itemId: 'incoming-frozen',
      title: 'Old frozen item',
      url: 'https://example.com/frozen-story',
      body: 'Old frozen body.',
      publishedAt: new Date(NOW.getTime() - 50 * HOUR_MS),
    });
    harness.content.listItemsForSources.mockResolvedValue([
      oldIncoming,
      freshIncoming,
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.itemsIncluded).toBe(2);
    expect(result.storiesCreated).toBe(0);
    expect(advanceStory.materialVersion).toBe(2);
    expect(advanceStory.useByAt).toEqual(
      expectedUseBy('call_in', freshIncoming.publishedAt),
    );
    expect(advanceStory.updatedAt).toEqual(NOW);
    expect(frozenStory.materialVersion).toBe(2);
    expect(frozenStory.useByAt).toEqual(farUseBy);
    expect(frozenStory.updatedAt).toEqual(NOW);
  });

  it('stores the complete Reddit payload with all comments, link snapshot and ordered media', async () => {
    const harness = createHarness();
    harness.content.listSources.mockResolvedValue([
      contentSource(REDDIT_SOURCE, 'AskReddit Community'),
    ]);
    const snapshot = makeSnapshot({
      text: 'Complete linked story text that must be kept in full.',
      images: [
        {
          position: 0,
          storedPath: 'link/images/lead.jpg',
          sha256: 'b'.repeat(64),
          width: 800,
          height: 600,
          caption: 'Lead image',
          fetchStatus: 'stored',
        },
      ],
    });
    const media: PostMediaData[] = [
      makeMedia({
        id: 'media-2',
        position: 2,
        storedPath: 'reddit/images/c.jpg',
        sha256: 'c'.repeat(64),
        sourceUrl: 'https://i.redd.it/c.jpg',
      }),
      makeMedia({
        id: 'media-0',
        position: 0,
        storedPath: 'reddit/images/a.jpg',
        sha256: 'a'.repeat(64),
        sourceUrl: 'https://i.redd.it/a.jpg',
      }),
      {
        id: 'media-1',
        position: 1,
        mediaKind: 'video',
        sourceUrl: 'https://i.redd.it/v.mp4',
        storedPath: null,
        sha256: null,
        width: 720,
        height: 480,
        fetchStatus: 'metadata_only',
      },
    ];
    const item = redditItem({
      itemId: 'post-payload',
      title: 'Full snapshot post',
      url: 'https://www.reddit.com/r/example/comments/postpayload/full/',
      author: 'original-poster',
      publishedAt: new Date('2026-12-16T09:00:00.000Z'),
      postKind: 'gallery',
      body: 'The complete Reddit body, never an excerpt. '.repeat(10),
      comments: [
        {
          id: 'comment-1',
          redditId: 'rc1',
          author: 'alice',
          body: 'First complete comment',
          score: 12,
          publishedAt: new Date('2026-12-16T10:00:00.000Z'),
          parentRedditId: null,
          isOp: false,
        },
        {
          id: 'comment-2',
          redditId: 'rc2',
          author: null,
          body: 'Second comment with a negative score is still kept',
          score: -3,
          publishedAt: new Date('2026-12-16T11:00:00.000Z'),
          parentRedditId: 'rc1',
          isOp: true,
        },
        {
          id: 'comment-3',
          redditId: 'rc3',
          author: 'bob',
          body: 'Third comment',
          score: 0,
          publishedAt: new Date('2026-12-16T12:00:00.000Z'),
          parentRedditId: 'rc2',
          isOp: false,
        },
      ],
      linkSnapshot: snapshot,
      media,
    });
    harness.content.listItemsForSources.mockResolvedValue([item]);
    const service = await createService(harness);

    await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(harness.store.storyItems).toHaveLength(1);
    const stored = harness.store.storyItems[0];
    expect(stored.sourceName).toBe('AskReddit Community');
    expect(stored.author).toBe('original-poster');
    expect(stored.score).toBeNull();
    expect(stored.payload).toEqual(storyItemPayloadFromContentItem(item));
    const payload = stored.payload;
    expect('postKind' in payload).toBe(true);
    if (!('postKind' in payload)) return;
    expect(payload.postKind).toBe('gallery');
    expect(payload.body).toBe(item.material.body);
    expect(payload.comments).toHaveLength(3);
    expect(payload.comments.map((comment) => comment.author)).toEqual([
      'alice',
      null,
      'bob',
    ]);
    expect(payload.comments.map((comment) => comment.publishedAt)).toEqual([
      '2026-12-16T10:00:00.000Z',
      '2026-12-16T11:00:00.000Z',
      '2026-12-16T12:00:00.000Z',
    ]);
    expect(payload.comments[1].isOp).toBe(true);
    expect(payload.comments[1].score).toBe(-3);
    expect(payload.linkSnapshot).toEqual(snapshot);
    expect(payload.media.map((entry) => entry.id)).toEqual([
      'media-0',
      'media-1',
      'media-2',
    ]);
    expect(payload.media.map((entry) => entry.sha256)).toEqual([
      'a'.repeat(64),
      null,
      'c'.repeat(64),
    ]);
  });

  it('stores the content score when the item supplies one and null otherwise', async () => {
    const harness = createHarness();
    const scored = Object.assign(
      redditItem({
        itemId: 'post-scored',
        title: 'Scored post',
        url: 'https://example.com/scored',
        body: 'Scored body.',
      }),
      { score: 42 },
    );
    const unscored = redditItem({
      itemId: 'post-unscored',
      title: 'Unscored post',
      url: 'https://example.com/unscored',
      body: 'Unscored body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([scored, unscored]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(2);
    const scoredItem = harness.store.storyItems.find(
      (item) => item.itemId === 'post-scored',
    );
    const unscoredItem = harness.store.storyItems.find(
      (item) => item.itemId === 'post-unscored',
    );
    expect(scoredItem?.score).toBe(42);
    expect(unscoredItem?.score).toBeNull();
  });

  it('falls back to the source id when listSources has no name for the source', async () => {
    const harness = createHarness();
    const unknownSource: SourceRef = { kind: 'reddit', id: 'sub-missing' };
    harness.content.listSources.mockResolvedValue([]);
    const item = redditItem({
      itemId: 'post-unnamed',
      source: unknownSource,
      title: 'Unnamed source story',
      url: 'https://example.com/unnamed-source',
      body: 'Unnamed source body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([item]);
    const service = await createService(harness);

    await service.prepareStories(
      { channelId: CHANNEL, sources: [unknownSource] },
      NOW,
    );

    expect(harness.store.storyItems).toHaveLength(1);
    const stored = harness.store.storyItems[0];
    expect(stored.sourceKind).toBe('reddit');
    expect(stored.sourceId).toBe('sub-missing');
    expect(stored.sourceName).toBe('sub-missing');
  });

  it('does not join an open story older than the lookback window', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-old-open',
      title: 'Old open story',
      createdAt: new Date(NOW.getTime() - (STORY_LOOKBACK_HOURS + 1) * HOUR_MS),
    });
    const existingItem = redditItem({
      itemId: 'seed-old-open',
      title: 'Old open title',
      url: 'https://example.com/old-open',
      body: 'Old open body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-old-open',
      title: 'Fresh item for old story',
      url: 'https://example.com/old-open',
      body: 'Fresh body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-old-open',
    );
    expect(added?.storyId).not.toBe('story-old-open');
  });

  it('never matches against a parked story', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-parked-match',
      status: 'parked',
      title: 'Parked story',
    });
    const existingItem = redditItem({
      itemId: 'seed-parked',
      title: 'Parked title',
      url: 'https://example.com/parked-story',
      body: 'Parked body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-parked',
      title: 'Fresh item matching parked',
      url: 'https://example.com/parked-story',
      body: 'Fresh body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.itemsSuppressed).toBe(0);
    expect(result.matchesRecorded).toBe(0);
    expect(story.materialVersion).toBe(1);
    expect(story.status).toBe('parked');
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-parked',
    );
    expect(added?.storyId).not.toBe('story-parked-match');
    expect(added?.suppressed).toBe(false);
  });

  it('processes new items newest-first and lets an earlier new story receive a later item', async () => {
    const harness = createHarness();
    const newest = redditItem({
      itemId: 'post-newest',
      title: 'Newest title',
      url: 'https://www.reddit.com/r/example/comments/sharedpost/fresh/',
      publishedAt: new Date(NOW.getTime() - HOUR_MS),
      body: 'Newest body.',
    });
    const older = redditItem({
      itemId: 'post-older',
      title: 'Older title',
      url: 'https://www.reddit.com/r/example/comments/sharedpost/fresh/?utm_source=older',
      publishedAt: new Date(NOW.getTime() - 3 * HOUR_MS),
      body: 'Older body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([older, newest]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(2);
    expect(result.matchesRecorded).toBe(1);
    expect(harness.store.stories).toHaveLength(1);
    const story = harness.store.stories[0];
    expect(story.title).toBe('Newest title');
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(0);
    expect(story.status).toBe('open');
    expect(story.useByAt).toEqual(expectedUseBy('call_in', newest.publishedAt));
    expect(harness.store.storyItems).toHaveLength(2);
    const byPosition = [...harness.store.storyItems].sort(
      (left, right) => left.position - right.position,
    );
    expect(byPosition.map((item) => item.itemId)).toEqual([
      'post-newest',
      'post-older',
    ]);
    expect(byPosition.map((item) => item.position)).toEqual([0, 1]);
    expect(byPosition.every((item) => item.storyId === story.id)).toBe(true);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'post-older',
        rightItemId: 'post-newest',
        method: 'exact',
        score: 1,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('skips video-only posts without creating or joining a story', async () => {
    const harness = createHarness();
    const textItem = redditItem({
      itemId: 'text-post',
      title: 'A normal text post title',
      body: 'A complete text body with enough material for a story.',
    });
    const videoItem = redditItem({
      itemId: 'video-post',
      title: 'A native video post title',
      url: 'https://www.reddit.com/r/example/comments/video-post/video/',
      body: '',
      postKind: 'video',
      comments: [],
    });
    harness.content.listItemsForSources.mockResolvedValue([
      textItem,
      videoItem,
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result).toEqual({
      ...EMPTY_RESULT,
      itemsScanned: 2,
      itemsSkipped: 1,
      itemsIncluded: 1,
      storiesCreated: 1,
    });
    expect(harness.store.stories).toHaveLength(1);
    expect(harness.store.storyItems).toHaveLength(1);
    const stored = harness.store.storyItems[0];
    expect(stored.itemId).toBe('text-post');
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
  });

  it('sorts items with the same publication time by item key', async () => {
    const harness = createHarness();
    const publishedAt = new Date(NOW.getTime() - HOUR_MS);
    const itemB = redditItem({
      itemId: 'post-b',
      title: 'B title',
      url: 'https://www.reddit.com/r/example/comments/tiepost/fresh/?utm_source=b',
      publishedAt,
      body: 'B body.',
    });
    const itemA = redditItem({
      itemId: 'post-a',
      title: 'A title',
      url: 'https://www.reddit.com/r/example/comments/tiepost/fresh/?utm_source=a',
      publishedAt,
      body: 'A body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([itemB, itemA]);
    const service = await createService(harness);

    await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(harness.store.stories).toHaveLength(1);
    expect(harness.store.stories[0].title).toBe('A title');
    const byPosition = [...harness.store.storyItems].sort(
      (left, right) => left.position - right.position,
    );
    expect(byPosition.map((item) => item.itemId)).toEqual(['post-a', 'post-b']);
  });

  it('breaks a verified-match tie deterministically by the compared item key', async () => {
    const harness = createHarness();
    const title = 'Tied full text title';
    const body = 'Tied complete body with enough words to compare.';
    const itemB = redditItem({
      itemId: 'b-item',
      title,
      url: 'https://www.reddit.com/r/example/comments/itemb/tied/',
      body,
    });
    const itemA = redditItem({
      itemId: 'a-item',
      title,
      url: 'https://www.reddit.com/r/example/comments/itema/tied/',
      body,
    });
    const storyB = makeStory({ id: 'story-0', title: 'Tie story B' });
    const storyA = makeStory({ id: 'story-9', title: 'Tie story A' });
    seedOpenStoryWithItem(harness, storyB, itemB);
    seedOpenStoryWithItem(harness, storyA, itemA);
    const incoming = redditItem({
      itemId: 'incoming-tie',
      title,
      url: 'https://www.reddit.com/r/example/comments/incoming/tied/',
      body,
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(storyA.materialVersion).toBe(2);
    expect(storyB.materialVersion).toBe(1);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-tie',
    );
    expect(added?.storyId).toBe('story-9');
    expect(added?.suppressed).toBe(false);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'incoming-tie',
        rightItemId: 'a-item',
        method: 'exact',
        score: 1,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('rolls back story and item writes when the transaction fails', async () => {
    const harness = createHarness();
    const oldUpdatedAt = new Date(NOW.getTime() - 4 * HOUR_MS);
    const oldUseBy = new Date(NOW.getTime() + 40 * HOUR_MS);
    const story = makeStory({
      id: 'story-rollback',
      title: 'Rollback story',
      materialVersion: 1,
      gatedVersion: 0,
      useByAt: oldUseBy,
      updatedAt: oldUpdatedAt,
    });
    const existingItem = redditItem({
      itemId: 'seed-rollback',
      title: 'Rollback seed',
      url: 'https://example.com/rollback-story',
      body: 'Rollback seed body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const matchingIncoming = redditItem({
      itemId: 'incoming-rollback',
      title: 'Matching rollback item',
      url: 'https://example.com/rollback-story',
      body: 'Matching rollback body.',
      publishedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const unrelatedIncoming = redditItem({
      itemId: 'incoming-new-rollback',
      title: 'New rollback story',
      url: 'https://example.com/new-rollback',
      body: 'New rollback body.',
      publishedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    harness.content.listItemsForSources.mockResolvedValue([
      unrelatedIncoming,
      matchingIncoming,
    ]);
    harness.setFlushError(new Error('flush failed'));
    const service = await createService(harness);

    await expect(
      service.prepareStories(
        { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
        NOW,
      ),
    ).rejects.toThrow('flush failed');

    expect(harness.store.stories).toHaveLength(1);
    const restored = harness.store.stories[0];
    expect(restored.id).toBe('story-rollback');
    expect(restored.status).toBe('open');
    expect(restored.materialVersion).toBe(1);
    expect(restored.gatedVersion).toBe(0);
    expect(restored.useByAt).toEqual(oldUseBy);
    expect(restored.updatedAt).toEqual(oldUpdatedAt);
    expect(harness.store.storyItems).toHaveLength(1);
    expect(harness.store.storyItems[0].itemId).toBe('seed-rollback');
    expect(harness.store.storyItems[0].storyId).toBe('story-rollback');
  });

  it('reuses cached positive evidence instead of recomputing or rewriting the pair', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-cache-positive',
      title: 'Cached positive story',
    });
    const seed = redditItem({
      itemId: 'a-cache-seed',
      title: 'Garden tomatoes ripened early this summer',
      url: 'https://example.com/garden-story',
      body: 'Tomato plants produced bright fruit after a warm spring.',
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'b-cache-incoming',
      title: 'Regional rail timetable changes next month',
      url: 'https://example.com/rail-story',
      body: 'New commuter trains will stop at the rebuilt station.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue([
      new StoryMatch(
        pairKey(
          { kind: 'reddit_post', itemId: 'a-cache-seed' },
          { kind: 'reddit_post', itemId: 'b-cache-incoming' },
        ),
        'reddit_post',
        'a-cache-seed',
        'reddit_post',
        'b-cache-incoming',
        'minhash',
        0.82,
        true,
        GROUPING_METHOD_VERSION,
        NOW,
        'cached-positive-row',
      ),
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(harness.match.listForVersion).toHaveBeenCalledWith(
      GROUPING_METHOD_VERSION,
      { em: harness.transactions[0] },
    );
    expect(result.storiesCreated).toBe(0);
    expect(result.storiesReopened).toBe(0);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(0);
    expect(result.cachedComparisonsReused).toBe(1);
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
    expect(harness.store.stories).toHaveLength(1);
    expect(story.materialVersion).toBe(2);
    expect(story.gatedVersion).toBe(0);
    expect(story.status).toBe('open');
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'b-cache-incoming',
    );
    expect(added?.storyId).toBe(story.id);
    expect(added?.position).toBe(1);
    expect(added?.suppressed).toBe(false);
  });

  it('uses complete cached negative outcomes to skip matching even identical material', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-cache-negative',
      title: 'Cached negative story',
    });
    const sharedUrl = 'https://example.com/identical-cached-story';
    const seed = redditItem({
      itemId: 'a-cache-negative-seed',
      title: 'Shared cached story title',
      url: sharedUrl,
      body: 'Shared cached story body with identical material.',
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'b-cache-negative-incoming',
      title: 'Shared cached story title',
      url: sharedUrl,
      body: 'Shared cached story body with identical material.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue(
      (['exact', 'image', 'minhash', 'simhash'] as const).map(
        (method, index) =>
          new StoryMatch(
            pairKey(
              { kind: 'reddit_post', itemId: 'a-cache-negative-seed' },
              { kind: 'reddit_post', itemId: 'b-cache-negative-incoming' },
            ),
            'reddit_post',
            'a-cache-negative-seed',
            'reddit_post',
            'b-cache-negative-incoming',
            method,
            null,
            false,
            GROUPING_METHOD_VERSION,
            NOW,
            `cached-negative-row-${index}`,
          ),
      ),
    );
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(0);
    expect(result.cachedComparisonsReused).toBe(1);
    expect(harness.match.recordEvidence).not.toHaveBeenCalled();
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    expect(story.updatedAt).toEqual(new Date(NOW.getTime() - 2 * HOUR_MS));
    const created = harness.store.stories.find(
      (candidate) => candidate.id !== story.id,
    );
    expect(created?.title).toBe('Shared cached story title');
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'b-cache-negative-incoming',
    );
    expect(added?.storyId).toBe(created?.id);
    expect(added?.suppressed).toBe(false);
  });

  it('ignores an old-version cached positive instead of joining unrelated material', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-old-positive',
      title: 'Old version positive story',
    });
    const seed = redditItem({
      itemId: 'a-old-positive-seed',
      title: 'Solar panels installed on the town hall roof',
      url: 'https://example.com/solar-story',
      body: 'Crews finished the rooftop installation after a summer of work.',
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'b-old-positive-incoming',
      title: 'The harbor market moves to a winter schedule',
      url: 'https://example.com/market-story',
      body: 'Stallholders will trade indoors from the first weekend of October.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue([
      new StoryMatch(
        pairKey(
          { kind: 'reddit_post', itemId: 'a-old-positive-seed' },
          { kind: 'reddit_post', itemId: 'b-old-positive-incoming' },
        ),
        'reddit_post',
        'a-old-positive-seed',
        'reddit_post',
        'b-old-positive-incoming',
        'exact',
        1,
        true,
        'v0',
        NOW,
        'old-positive-row',
      ),
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(story.materialVersion).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'b-old-positive-incoming',
        rightItemId: 'a-old-positive-seed',
        methodVersion: GROUPING_METHOD_VERSION,
        sameStory: false,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('ignores an old-version cached refusal and matches identical material afresh', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-old-negative',
      title: 'Old version negative story',
    });
    const sharedUrl = 'https://example.com/old-version-shared';
    const seed = redditItem({
      itemId: 'a-old-negative-seed',
      title: 'Shared old-version story title',
      url: sharedUrl,
      body: 'Shared old-version story body that is identical.',
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'b-old-negative-incoming',
      title: 'Shared old-version story title',
      url: sharedUrl,
      body: 'Shared old-version story body that is identical.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue(
      (['exact', 'image', 'minhash', 'simhash'] as const).map(
        (method) =>
          new StoryMatch(
            pairKey(
              { kind: 'reddit_post', itemId: 'a-old-negative-seed' },
              { kind: 'reddit_post', itemId: 'b-old-negative-incoming' },
            ),
            'reddit_post',
            'a-old-negative-seed',
            'reddit_post',
            'b-old-negative-incoming',
            method,
            null,
            false,
            'v0',
            NOW,
            `old-negative-row-${method}`,
          ),
      ),
    );
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(0);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(result.matchesRecorded).toBe(1);
    expect(result.negativeComparisonsRecorded).toBe(0);
    expect(story.materialVersion).toBe(2);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledWith(
      expect.objectContaining({
        leftItemId: 'b-old-negative-incoming',
        rightItemId: 'a-old-negative-seed',
        methodVersion: GROUPING_METHOD_VERSION,
        sameStory: true,
      }),
      { em: harness.transactions[0], now: NOW },
    );
  });

  it('recomputes a partially cached comparison and records all negative methods', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-partial-cache',
      title: 'Partial cache story',
    });
    const seed = redditItem({
      itemId: 'a-partial-seed',
      title: 'A local library extends evening hours',
      url: 'https://example.com/library-story',
      body: 'The library will stay open later on weeknights after a vote.',
    });
    seedOpenStoryWithItem(harness, story, seed);
    const incoming = redditItem({
      itemId: 'b-partial-incoming',
      title: 'Coastal ferry adds an early morning crossing',
      url: 'https://example.com/ferry-story',
      body: 'Commuters will get an earlier boat to the mainland from Monday.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    harness.match.listForVersion.mockResolvedValue([
      new StoryMatch(
        pairKey(
          { kind: 'reddit_post', itemId: 'a-partial-seed' },
          { kind: 'reddit_post', itemId: 'b-partial-incoming' },
        ),
        'reddit_post',
        'a-partial-seed',
        'reddit_post',
        'b-partial-incoming',
        'exact',
        null,
        false,
        GROUPING_METHOD_VERSION,
        NOW,
        'cached-partial-row',
      ),
    ]);
    const service = await createService(harness);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.storiesCreated).toBe(1);
    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(result.negativeComparisonsRecorded).toBe(1);
    expect(result.cachedComparisonsReused).toBe(0);
    expect(harness.store.stories).toHaveLength(2);
    expect(story.materialVersion).toBe(1);
    expect(harness.match.recordEvidence).toHaveBeenCalledTimes(4);
    const recorded = harness.match.recordEvidence.mock.calls.map(
      (call) => (call as unknown[])[0] as Record<string, unknown>,
    );
    expect(recorded.map((row) => row.method).sort()).toEqual([
      'exact',
      'image',
      'minhash',
      'simhash',
    ]);
    for (const row of recorded) {
      expect(row).toEqual({
        leftKind: 'reddit_post',
        leftItemId: 'b-partial-incoming',
        rightKind: 'reddit_post',
        rightItemId: 'a-partial-seed',
        method: row.method,
        methodVersion: GROUPING_METHOD_VERSION,
        score: null,
        sameStory: false,
      });
      expect(harness.match.recordEvidence).toHaveBeenCalledWith(row, {
        em: harness.transactions[0],
        now: NOW,
      });
    }
  });

  it('groups correctly without StoryMatchService and never reads a cache', async () => {
    const harness = createHarness();
    const story = makeStory({ id: 'story-no-cache', title: 'No cache story' });
    const existingItem = redditItem({
      itemId: 'seed-no-cache',
      title: 'No cache seed',
      url: 'https://example.com/no-cache-story',
      body: 'No cache seed body.',
    });
    seedOpenStoryWithItem(harness, story, existingItem);
    const incoming = redditItem({
      itemId: 'incoming-no-cache',
      title: 'No cache incoming',
      url: 'https://example.com/no-cache-story?utm_source=no-cache',
      body: 'No cache incoming body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    const service = await createService(harness, false);

    const result = await service.prepareStories(
      { channelId: CHANNEL, sources: [REDDIT_SOURCE] },
      NOW,
    );

    expect(result.itemsIncluded).toBe(1);
    expect(result.matchesRecorded).toBe(0);
    expect(story.materialVersion).toBe(2);
    expect(harness.store.stories).toHaveLength(1);
    const added = harness.store.storyItems.find(
      (item) => item.itemId === 'incoming-no-cache',
    );
    expect(added?.storyId).toBe('story-no-cache');
    expect(added?.suppressed).toBe(false);
  });

  it('does not start when the claim guard is already lost', async () => {
    const harness = createHarness();
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(false));
    const service = await createService(harness);

    await expect(
      service.prepareStories(
        {
          channelId: CHANNEL,
          sources: [REDDIT_SOURCE],
          claimGuard: guard,
        },
        NOW,
      ),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(harness.content.listItemsForSources).not.toHaveBeenCalled();
    expect(harness.em.transactional).not.toHaveBeenCalled();
  });

  it('rolls back its transaction when the claim is lost while preparing', async () => {
    const harness = createHarness();
    const story = makeStory({
      id: 'story-claim-abort',
      title: 'Claim abort story',
      materialVersion: 1,
      gatedVersion: 0,
    });
    const seeded = redditItem({
      itemId: 'seed-claim-abort',
      title: 'Claim abort seed',
      url: 'https://example.com/claim-abort-story',
      body: 'Claim abort seed body.',
    });
    seedOpenStoryWithItem(harness, story, seeded);
    const incoming = redditItem({
      itemId: 'incoming-claim-abort',
      title: 'Claim abort incoming',
      url: 'https://example.com/claim-abort-story',
      body: 'Claim abort incoming body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([incoming]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    harness.match.recordEvidence.mockImplementation(() => {
      held = false;
      return Promise.resolve(undefined);
    });
    const service = await createService(harness);

    await expect(
      service.prepareStories(
        {
          channelId: CHANNEL,
          sources: [REDDIT_SOURCE],
          claimGuard: guard,
        },
        NOW,
      ),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(harness.store.stories).toHaveLength(1);
    expect(harness.store.stories[0].id).toBe('story-claim-abort');
    expect(harness.store.stories[0].materialVersion).toBe(1);
    expect(harness.store.storyItems).toHaveLength(1);
    expect(harness.store.storyItems[0].itemId).toBe('seed-claim-abort');
  });

  it('rolls back already flushed story writes when the claim is lost', async () => {
    const harness = createHarness();
    const item = redditItem({
      itemId: 'flushed-claim-abort',
      title: 'Flushed claim abort',
      url: 'https://example.com/flushed-claim-abort',
      body: 'Flushed claim abort body.',
    });
    harness.content.listItemsForSources.mockResolvedValue([item]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    let flushes = 0;
    harness.setFlushHook(() => {
      flushes += 1;
      if (flushes === 2) held = false;
    });
    const service = await createService(harness);

    await expect(
      service.prepareStories(
        {
          channelId: CHANNEL,
          sources: [REDDIT_SOURCE],
          claimGuard: guard,
        },
        NOW,
      ),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(flushes).toBe(2);
    expect(harness.store.stories).toHaveLength(0);
    expect(harness.store.storyItems).toHaveLength(0);
  });
});
