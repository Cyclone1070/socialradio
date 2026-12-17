import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import { ConfigService } from '@nestjs/config';
import {
  RssCollectorService,
  RSS_FAILURE_COOLDOWN_BASE_MS,
  RSS_ITEMS_PER_FETCH,
  RSS_MAX_STORED_TEXT_CHARS,
  RSS_RAW_WINDOW_MS,
} from './rss-collector.service';
import { SafeFetchError, SafeHttpClient } from './safe-http.client';
import type { SafeHttpResult } from './safe-http.client';
import { RssFeed } from './entities/rss-feed.entity';
import { Article } from './entities/article.entity';
import { ArticleSource } from './entities/article-source.entity';
import { RssFeedSchema } from '../infrastructure/database/schemas/content.schema';

const NOW = new Date('2026-12-17T12:00:00.000Z');

function makeXml(items: string[]): string {
  return [
    '<?xml version="1.0"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
    '<channel><title>Feed Title</title>',
    ...items,
    '</channel></rss>',
  ].join('');
}

function makeItem(parts: {
  guid?: string;
  title?: string;
  link?: string;
  summary?: string;
  content?: string;
  author?: string;
  pubDate?: Date;
}): string {
  return [
    '<item>',
    parts.guid !== undefined ? `<guid>${parts.guid}</guid>` : '',
    parts.title !== undefined ? `<title>${parts.title}</title>` : '',
    parts.link !== undefined ? `<link>${parts.link}</link>` : '',
    parts.summary !== undefined
      ? `<description>${parts.summary}</description>`
      : '',
    parts.content !== undefined
      ? `<content:encoded>${parts.content}</content:encoded>`
      : '',
    parts.author !== undefined ? `<author>${parts.author}</author>` : '',
    parts.pubDate !== undefined
      ? `<pubDate>${parts.pubDate.toISOString()}</pubDate>`
      : '',
    '</item>',
  ].join('');
}

function makeResponse(
  body: string,
  headers: Record<string, string> = {},
): SafeHttpResult {
  return {
    status: 200,
    headers: new Headers({
      'content-type': 'application/rss+xml',
      ...headers,
    }),
    body: Buffer.from(body),
    finalUrl: 'https://example.com/feed.xml',
    redirects: 0,
  };
}

describe('RssCollectorService', () => {
  let service: RssCollectorService;
  let feed: RssFeed;
  let articleIdCounter: number;

  const mockFeedRepo = {
    findOne: jest.fn(),
    nativeUpdate: jest.fn(),
  };
  const mockTx = {
    findOne: jest.fn(),
    persist: jest.fn(),
    flush: jest.fn(),
  };
  const mockEm = {
    flush: jest.fn(),
    transactional: jest.fn(),
  };
  const mockConfig = { get: jest.fn() };
  const mockHttp = { get: jest.fn() };

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();
    articleIdCounter = 0;

    feed = new RssFeed(
      'Example News',
      'https://example.com/feed.xml',
      'feed-1',
      new Date('2026-12-01T00:00:00.000Z'),
    );
    feed.etag = '"v1"';
    feed.lastModified = 'Wed, 16 Dec 2026 10:00:00 GMT';

    mockFeedRepo.findOne.mockResolvedValue(feed);
    mockFeedRepo.nativeUpdate.mockResolvedValue(1);
    mockEm.flush.mockResolvedValue(undefined);
    mockTx.findOne.mockResolvedValue(null);
    mockTx.persist.mockImplementation((entity: unknown) => {
      if (entity instanceof Article && !entity.id) {
        articleIdCounter += 1;
        Object.assign(entity, { _id: `article-${articleIdCounter}` });
      }
    });
    mockTx.flush.mockResolvedValue(undefined);
    mockEm.transactional.mockImplementation(
      (callback: (tx: typeof mockTx) => Promise<unknown>) => callback(mockTx),
    );
    mockConfig.get.mockImplementation((key: string) => {
      if (key === 'RSS_FETCH_TIMEOUT_MS') return '15000';
      if (key === 'RSS_MAX_BYTES') return '2000000';
      return null;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RssCollectorService,
        {
          provide: getRepositoryToken(RssFeedSchema),
          useValue: mockFeedRepo,
        },
        { provide: EntityManager, useValue: mockEm },
        { provide: ConfigService, useValue: mockConfig },
        { provide: SafeHttpClient, useValue: mockHttp },
      ],
    }).compile();

    service = module.get<RssCollectorService>(RssCollectorService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('fetches conditionally, stores a new article and provenance, then marks the feed fresh', async () => {
    const publishedAt = new Date('2026-12-17T11:00:00.000Z');
    mockHttp.get.mockResolvedValue(
      makeResponse(
        makeXml([
          makeItem({
            guid: 'guid-1',
            title: 'New story',
            link: 'https://example.com/story?utm_source=feed#top',
            summary: 'Summary',
            content: 'Content',
            author: 'Ada',
            pubDate: publishedAt,
          }),
        ]),
        {
          etag: '"v2"',
          'last-modified': 'Thu, 17 Dec 2026 11:00:00 GMT',
        },
      ),
    );

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'collected', articlesStored: 1 });
    expect(mockHttp.get).toHaveBeenCalledWith(
      feed.url,
      expect.objectContaining({
        timeoutMs: 15000,
        maxBytes: 2000000,
        headers: expect.objectContaining({
          'If-None-Match': '"v1"',
          'If-Modified-Since': 'Wed, 16 Dec 2026 10:00:00 GMT',
        }) as Record<string, string>,
      }),
    );

    const persisted = mockTx.persist.mock.calls.map(
      (call: unknown[]) => call[0],
    );
    const article = persisted.find(
      (entity: unknown): entity is Article => entity instanceof Article,
    );
    const source = persisted.find(
      (entity: unknown): entity is ArticleSource =>
        entity instanceof ArticleSource,
    );
    expect(article).toBeDefined();
    expect(article?.canonicalUrl).toBe('https://example.com/story');
    expect(article?.title).toBe('New story');
    expect(article?.summary).toBe('Summary');
    expect(article?.content).toBe('Content');
    expect(article?.publicationName).toBe('Example News');
    expect(article?.author).toBe('Ada');
    expect(article?.publishedAt).toEqual(publishedAt);
    expect(source?.articleId).toBe(article?.id);
    expect(source?.rssFeedId).toBe('feed-1');
    expect(source?.guid).toBe('guid-1');
    expect(source?.originalUrl).toBe(
      'https://example.com/story?utm_source=feed#top',
    );

    expect(feed.etag).toBe('"v2"');
    expect(feed.lastModified).toBe('Thu, 17 Dec 2026 11:00:00 GMT');
    expect(feed.lastFetchedAt).toEqual(NOW);
    expect(feed.fetchCooldownUntil).toBeNull();
    expect(mockEm.flush).toHaveBeenCalled();
    expect(mockFeedRepo.nativeUpdate).toHaveBeenLastCalledWith(
      { id: 'feed-1', fetchClaimId: expect.any(String) as string },
      { fetchStartedAt: null, fetchClaimId: null },
    );
  });

  it('records a 304 as fresh without parsing or storing anything', async () => {
    mockHttp.get.mockResolvedValue({
      status: 304,
      headers: new Headers({ etag: '"v1"' }),
      body: Buffer.alloc(0),
      finalUrl: feed.url,
      redirects: 0,
    });

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'not_modified', articlesStored: 0 });
    expect(feed.lastFetchedAt).toEqual(NOW);
    expect(feed.fetchCooldownUntil).toBeNull();
    expect(feed.etag).toBe('"v1"');
    expect(mockTx.findOne).not.toHaveBeenCalled();
    expect(mockTx.persist).not.toHaveBeenCalled();
    expect(mockEm.flush).toHaveBeenCalled();
  });

  it('skips items older than the raw window and caps summary and content at 20k characters', async () => {
    const longSummary = 's'.repeat(RSS_MAX_STORED_TEXT_CHARS + 5000);
    const longContent = 'c'.repeat(RSS_MAX_STORED_TEXT_CHARS + 5000);
    mockHttp.get.mockResolvedValue(
      makeResponse(
        makeXml([
          makeItem({
            guid: 'old-guid',
            title: 'Old story',
            link: 'https://example.com/old',
            pubDate: new Date(NOW.getTime() - RSS_RAW_WINDOW_MS - 60_000),
          }),
          makeItem({
            guid: 'new-guid',
            title: 'New story',
            link: 'https://example.com/new',
            summary: longSummary,
            content: longContent,
            pubDate: new Date(NOW.getTime() - 60_000),
          }),
        ]),
      ),
    );

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'collected', articlesStored: 1 });
    const persisted = mockTx.persist.mock.calls.map(
      (call: unknown[]) => call[0],
    );
    const articles = persisted.filter(
      (entity: unknown): entity is Article => entity instanceof Article,
    );
    expect(articles).toHaveLength(1);
    expect(articles[0].title).toBe('New story');
    expect(articles[0].summary).toHaveLength(RSS_MAX_STORED_TEXT_CHARS);
    expect(articles[0].content).toHaveLength(RSS_MAX_STORED_TEXT_CHARS);
  });

  it('reuses an existing canonical article and skips an already linked source', async () => {
    const existing = new Article(
      'https://example.com/story',
      'Existing story',
      'Summary',
      null,
      'Example News',
      null,
      new Date('2026-12-16T00:00:00.000Z'),
      new Date('2026-12-16T00:00:00.000Z'),
      'article-1',
    );
    mockTx.findOne.mockImplementation((entity: unknown) => {
      if (entity === Article) return Promise.resolve(existing);
      if (entity === ArticleSource) {
        return Promise.resolve(
          new ArticleSource(
            'article-1',
            'feed-1',
            'guid-1',
            'https://example.com/story',
            NOW,
            'source-1',
          ),
        );
      }
      return Promise.resolve(null);
    });
    mockHttp.get.mockResolvedValue(
      makeResponse(
        makeXml([
          makeItem({
            guid: 'guid-1',
            title: 'Another title',
            link: 'https://example.com/story',
            pubDate: new Date(NOW.getTime() - 60_000),
          }),
        ]),
      ),
    );

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'collected', articlesStored: 0 });
    expect(mockTx.persist).not.toHaveBeenCalled();
    expect(mockTx.flush).not.toHaveBeenCalled();
  });

  it('retries an item when a concurrent writer created the same article first', async () => {
    let transactionCalls = 0;
    mockEm.transactional.mockImplementation(
      (callback: (tx: typeof mockTx) => Promise<unknown>) => {
        transactionCalls += 1;
        if (transactionCalls === 1) {
          return Promise.reject(
            Object.assign(new Error('duplicate key'), { code: '23505' }),
          );
        }
        return callback(mockTx);
      },
    );
    mockHttp.get.mockResolvedValue(
      makeResponse(
        makeXml([
          makeItem({
            guid: 'guid-1',
            title: 'Story',
            link: 'https://example.com/story',
            pubDate: new Date(NOW.getTime() - 60_000),
          }),
        ]),
      ),
    );

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'collected', articlesStored: 1 });
    expect(transactionCalls).toBe(2);
  });

  it('uses a guid as the canonical source when the item has no link', async () => {
    mockHttp.get.mockResolvedValue(
      makeResponse(
        makeXml([
          makeItem({
            guid: 'urn:example:guid-1',
            title: 'Guid-only story',
            pubDate: new Date(NOW.getTime() - 60_000),
          }),
        ]),
      ),
    );

    await expect(service.collectFeed('feed-1')).resolves.toEqual({
      status: 'collected',
      articlesStored: 1,
    });

    const article = mockTx.persist.mock.calls
      .map((call: unknown[]) => call[0])
      .find((entity: unknown): entity is Article => entity instanceof Article);
    expect(article?.canonicalUrl).toBe('urn:example:guid-1');
  });

  it('stores at most 50 new links per fetch', async () => {
    const items = Array.from({ length: RSS_ITEMS_PER_FETCH + 1 }, (_, index) =>
      makeItem({
        guid: `guid-${index}`,
        title: `Story ${index}`,
        link: `https://example.com/story-${index}`,
        pubDate: new Date(NOW.getTime() - 60_000),
      }),
    );
    mockHttp.get.mockResolvedValue(makeResponse(makeXml(items)));

    const result = await service.collectFeed('feed-1');

    expect(result).toEqual({ status: 'collected', articlesStored: 50 });
    const persisted = mockTx.persist.mock.calls.map(
      (call: unknown[]) => call[0],
    );
    const articles = persisted.filter(
      (entity: unknown): entity is Article => entity instanceof Article,
    );
    expect(articles).toHaveLength(50);
  });

  it('records an exponentially growing cooldown after failures and skips until it expires', async () => {
    mockHttp.get.mockRejectedValue(
      new SafeFetchError('network_error', 'network down'),
    );

    await expect(service.collectFeed('feed-1')).resolves.toMatchObject({
      status: 'failed',
      articlesStored: 0,
    });
    expect(feed.fetchCooldownUntil).toEqual(
      new Date(NOW.getTime() + RSS_FAILURE_COOLDOWN_BASE_MS),
    );

    const secondStart = new Date(
      NOW.getTime() + RSS_FAILURE_COOLDOWN_BASE_MS + 1,
    );
    jest.setSystemTime(secondStart);
    await expect(service.collectFeed('feed-1')).resolves.toMatchObject({
      status: 'failed',
    });
    expect(feed.fetchCooldownUntil).toEqual(
      new Date(secondStart.getTime() + RSS_FAILURE_COOLDOWN_BASE_MS * 2),
    );

    await expect(service.collectFeed('feed-1')).resolves.toEqual({
      status: 'skipped',
      reason: 'cooldown',
      articlesStored: 0,
    });
    expect(mockHttp.get).toHaveBeenCalledTimes(2);
  });

  it('records a cooldown when the response is not a parseable feed', async () => {
    mockHttp.get.mockResolvedValue(makeResponse('not xml'));

    await expect(service.collectFeed('feed-1')).resolves.toMatchObject({
      status: 'failed',
      articlesStored: 0,
    });
    expect(feed.fetchCooldownUntil).toEqual(
      new Date(NOW.getTime() + RSS_FAILURE_COOLDOWN_BASE_MS),
    );
    expect(mockEm.transactional).not.toHaveBeenCalled();
  });

  it('skips a feed in cooldown and a feed another worker claims', async () => {
    feed.fetchCooldownUntil = new Date(NOW.getTime() + 60_000);

    await expect(service.collectFeed('feed-1')).resolves.toEqual({
      status: 'skipped',
      reason: 'cooldown',
      articlesStored: 0,
    });
    expect(mockHttp.get).not.toHaveBeenCalled();

    feed.fetchCooldownUntil = null;
    mockFeedRepo.nativeUpdate.mockResolvedValueOnce(0);
    await expect(service.collectFeed('feed-1')).resolves.toEqual({
      status: 'skipped',
      reason: 'claim_held',
      articlesStored: 0,
    });
    expect(mockHttp.get).not.toHaveBeenCalled();
  });
});
