import { BadRequestException } from '@nestjs/common';
import { EntityRepository } from '@mikro-orm/postgresql';
import { ContentService } from './content.service';
import { Subreddit } from './entities/subreddit.entity';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { PostMedia } from './entities/post-media.entity';
import { RssFeed } from './entities/rss-feed.entity';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { RssCollectorService } from './rss-collector.service';

describe('ContentService', () => {
  const subredditRepo = {
    findAll: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
  };
  const postRepo = { findOne: jest.fn(), find: jest.fn() };
  const commentRepo = { find: jest.fn() };
  const rssFeedRepo = { findAll: jest.fn(), find: jest.fn() };
  const scraper = { ensureSubreddit: jest.fn() };
  const queue = { enqueue: jest.fn() };
  const rssCollector = { collectFeed: jest.fn() };
  let service: ContentService;

  beforeEach(() => {
    jest.clearAllMocks();
    scraper.ensureSubreddit.mockResolvedValue(undefined);
    queue.enqueue.mockResolvedValue({ id: 'job-1' });
    rssCollector.collectFeed.mockResolvedValue({
      status: 'collected',
      articlesStored: 0,
    });
    service = new ContentService(
      subredditRepo as unknown as EntityRepository<Subreddit>,
      postRepo as unknown as EntityRepository<Post>,
      commentRepo as unknown as EntityRepository<Comment>,
      rssFeedRepo as unknown as EntityRepository<RssFeed>,
      scraper as unknown as ScraperService,
      queue as unknown as ScrapeQueueService,
      rssCollector as unknown as RssCollectorService,
    );
  });

  it('creates the subreddit row before enqueueing a scrape', async () => {
    await service.scrapeSubreddit('AskReddit');

    expect(scraper.ensureSubreddit).toHaveBeenCalledWith('AskReddit');
    expect(queue.enqueue).toHaveBeenCalledWith('AskReddit');
    expect(scraper.ensureSubreddit.mock.invocationCallOrder[0]).toBeLessThan(
      queue.enqueue.mock.invocationCallOrder[0],
    );
  });

  it('does not enqueue when the row cannot be created', async () => {
    scraper.ensureSubreddit.mockRejectedValue(new Error('db down'));

    await expect(service.scrapeSubreddit('AskReddit')).rejects.toThrow(
      'db down',
    );
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  describe('ensureCollected', () => {
    it('enqueues a Reddit source through the scrape path', async () => {
      subredditRepo.findOne = jest
        .fn()
        .mockResolvedValue(new Subreddit('AskReddit', 'sub-1'));

      await expect(
        service.ensureCollected({ kind: 'reddit', id: 'sub-1' }),
      ).resolves.toBeUndefined();

      expect(subredditRepo.findOne).toHaveBeenCalledWith({ id: 'sub-1' });
      expect(scraper.ensureSubreddit).toHaveBeenCalledWith('askreddit');
      expect(queue.enqueue).toHaveBeenCalledWith('askreddit');
      expect(rssCollector.collectFeed).not.toHaveBeenCalled();
    });

    it('collects an RSS source directly', async () => {
      await expect(
        service.ensureCollected({ kind: 'rss', id: 'feed-1' }),
      ).resolves.toBeUndefined();

      expect(rssCollector.collectFeed).toHaveBeenCalledWith('feed-1');
      expect(subredditRepo.findOne).not.toHaveBeenCalled();
    });

    it('rejects a missing Reddit source', async () => {
      subredditRepo.findOne = jest.fn().mockResolvedValue(null);

      await expect(
        service.ensureCollected({ kind: 'reddit', id: 'sub-missing' }),
      ).rejects.toThrow(BadRequestException);
      expect(scraper.ensureSubreddit).not.toHaveBeenCalled();
      expect(queue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('listSources', () => {
    it('lists Reddit communities and RSS feeds with their collection state', async () => {
      const createdAt = new Date('2026-12-01T00:00:00.000Z');
      const sub = new Subreddit('AskReddit', 'sub-1', createdAt);
      sub.lastScrapedAt = new Date('2026-12-15T10:00:00.000Z');
      sub.scrapeStartedAt = new Date('2026-12-15T11:00:00.000Z');
      sub.scrapeCooldownUntil = new Date('2026-12-15T12:00:00.000Z');
      const feed = new RssFeed(
        'Example News',
        'https://example.com/feed.xml',
        'feed-1',
        createdAt,
      );
      feed.lastFetchedAt = new Date('2026-12-16T10:00:00.000Z');
      feed.fetchStartedAt = new Date('2026-12-16T11:00:00.000Z');
      feed.fetchCooldownUntil = new Date('2026-12-16T12:00:00.000Z');
      subredditRepo.findAll.mockResolvedValue([sub]);
      rssFeedRepo.findAll.mockResolvedValue([feed]);

      await expect(service.listSources()).resolves.toEqual([
        {
          kind: 'reddit',
          id: 'sub-1',
          name: 'askreddit',
          url: 'https://www.reddit.com/r/askreddit',
          lastCollectedAt: new Date('2026-12-15T10:00:00.000Z'),
          cooldownUntil: new Date('2026-12-15T12:00:00.000Z'),
          claimStartedAt: new Date('2026-12-15T11:00:00.000Z'),
          createdAt,
        },
        {
          kind: 'rss',
          id: 'feed-1',
          name: 'Example News',
          url: 'https://example.com/feed.xml',
          lastCollectedAt: new Date('2026-12-16T10:00:00.000Z'),
          cooldownUntil: new Date('2026-12-16T12:00:00.000Z'),
          claimStartedAt: new Date('2026-12-16T11:00:00.000Z'),
          createdAt,
        },
      ]);
    });
  });

  describe('validateSources', () => {
    it('accepts an existing Reddit source for a call-in slot', async () => {
      subredditRepo.find.mockResolvedValue([{ id: 'sub-1' }]);

      await expect(
        service.validateSources('call_in', [{ kind: 'reddit', id: 'sub-1' }]),
      ).resolves.toBeUndefined();

      expect(subredditRepo.find).toHaveBeenCalledWith({
        id: { $in: ['sub-1'] },
      });
      expect(rssFeedRepo.find).not.toHaveBeenCalled();
    });

    it('accepts existing RSS feeds for a news roundup slot', async () => {
      rssFeedRepo.find.mockResolvedValue([{ id: 'feed-1' }, { id: 'feed-2' }]);

      await expect(
        service.validateSources('news_roundup', [
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ]),
      ).resolves.toBeUndefined();

      expect(rssFeedRepo.find).toHaveBeenCalledWith({
        id: { $in: ['feed-1', 'feed-2'] },
      });
      expect(subredditRepo.find).not.toHaveBeenCalled();
    });

    it('rejects a source kind that does not fit the slot kind', async () => {
      await expect(
        service.validateSources('news_roundup', [
          { kind: 'reddit', id: 'sub-1' },
        ]),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.validateSources('call_in', [{ kind: 'rss', id: 'feed-1' }]),
      ).rejects.toThrow(BadRequestException);

      expect(subredditRepo.find).not.toHaveBeenCalled();
      expect(rssFeedRepo.find).not.toHaveBeenCalled();
    });

    it('rejects references to sources that do not exist', async () => {
      subredditRepo.find.mockResolvedValue([{ id: 'sub-1' }]);

      await expect(
        service.validateSources('call_in', [
          { kind: 'reddit', id: 'sub-1' },
          { kind: 'reddit', id: 'sub-missing' },
        ]),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('post and comment reads', () => {
    it('returns the post material fields, link snapshot and ordered media', async () => {
      const post = new Post(
        'sub-1',
        'reddit-1',
        'Title',
        'Body',
        10,
        new Date('2026-12-10T00:00:00.000Z'),
        new Date('2026-12-11T00:00:00.000Z'),
        'post-1',
      );
      post.author = 'alice';
      post.url = 'https://www.reddit.com/r/x/comments/reddit-1/title/';
      post.kind = 'gallery';
      post.linkUrl = 'https://example.com/story';
      post.linkSnapshot = {
        status: 'ok',
        canonicalUrl: 'https://example.com/story',
        finalUrl: 'https://example.com/story',
        title: 'Story',
        siteName: 'Example',
        author: null,
        publishedAt: null,
        text: 'Snapshot text',
        truncated: false,
        images: [],
        failureCode: null,
        contentHash: 'hash-1',
      };
      const media = new PostMedia(
        'post-1',
        0,
        'image',
        'https://i.redd.it/a.jpeg',
        'reddit/images/a.jpeg',
        'a'.repeat(64),
        1080,
        720,
        'stored',
        'media-1',
      );
      Object.defineProperty(post, 'media', {
        value: { getItems: () => [media] },
      });
      postRepo.findOne.mockResolvedValue(post);

      const result = await service.getPostData('post-1');

      expect(postRepo.findOne).toHaveBeenCalledWith(
        { id: 'post-1' },
        { populate: ['media'] },
      );
      expect(result).toEqual({
        id: 'post-1',
        subredditId: 'sub-1',
        redditId: 'reddit-1',
        title: 'Title',
        body: 'Body',
        score: 10,
        author: 'alice',
        url: 'https://www.reddit.com/r/x/comments/reddit-1/title/',
        publishedAt: new Date('2026-12-10T00:00:00.000Z'),
        kind: 'gallery',
        linkUrl: 'https://example.com/story',
        linkSnapshot: post.linkSnapshot,
        media: [
          {
            id: 'media-1',
            position: 0,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/a.jpeg',
            storedPath: 'reddit/images/a.jpeg',
            sha256: 'a'.repeat(64),
            width: 1080,
            height: 720,
            fetchStatus: 'stored',
          },
        ],
      });
    });

    it('returns null when the post is missing', async () => {
      postRepo.findOne.mockResolvedValue(null);
      await expect(service.getPostData('missing')).resolves.toBeNull();
    });

    it('maps the material fields for post lists too', async () => {
      const post = new Post(
        'sub-1',
        'reddit-2',
        'Title 2',
        'Body 2',
        4,
        new Date('2026-12-10T00:00:00.000Z'),
        new Date('2026-12-11T00:00:00.000Z'),
        'post-2',
      );
      post.author = '[deleted]';
      post.kind = 'text';
      postRepo.find.mockResolvedValue([post]);

      const [result] = await service.getPostsBySubredditIds(['sub-1']);

      expect(postRepo.find).toHaveBeenCalledWith(
        { subredditId: { $in: ['sub-1'] } },
        { populate: ['media'] },
      );
      expect(result).toMatchObject({
        id: 'post-2',
        author: '[deleted]',
        url: null,
        publishedAt: new Date('2026-12-10T00:00:00.000Z'),
        kind: 'text',
        linkUrl: null,
        linkSnapshot: null,
        media: [],
      });
    });

    it('maps comment authors and published times', async () => {
      const comment = new Comment(
        'post-1',
        'reddit-c1',
        'Body',
        3,
        null,
        false,
        new Date('2026-12-10T01:00:00.000Z'),
        'comment-1',
      );
      comment.author = 'bob';
      commentRepo.find.mockResolvedValue([comment]);

      await expect(service.getCommentsByPostIds(['post-1'])).resolves.toEqual([
        {
          id: 'comment-1',
          postId: 'post-1',
          redditId: 'reddit-c1',
          body: 'Body',
          score: 3,
          parentRedditId: null,
          isOp: false,
          author: 'bob',
          publishedAt: new Date('2026-12-10T01:00:00.000Z'),
        },
      ]);
    });
  });
});
