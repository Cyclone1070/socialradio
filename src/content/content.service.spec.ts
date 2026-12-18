import { BadRequestException } from '@nestjs/common';
import { EntityRepository } from '@mikro-orm/postgresql';
import { ContentService } from './content.service';
import { Subreddit } from './entities/subreddit.entity';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { PostMedia } from './entities/post-media.entity';
import { RssFeed } from './entities/rss-feed.entity';
import { Article } from './entities/article.entity';
import { ArticleSource } from './entities/article-source.entity';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { RssCollectorService } from './rss-collector.service';
import { serializeLocalFeatures } from './local-features';

const LOCAL_FEATURES = serializeLocalFeatures({
  width: 120,
  height: 90,
  keypoints: [
    [10, 20],
    [30, 40],
  ],
  descriptors: new Uint8Array(64).fill(0x5a),
});

describe('ContentService', () => {
  const subredditRepo = {
    findAll: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
  };
  const postRepo = { findOne: jest.fn(), find: jest.fn() };
  const commentRepo = { find: jest.fn() };
  const rssFeedRepo = { findAll: jest.fn(), find: jest.fn() };
  const articleRepo = { find: jest.fn() };
  const articleSourceRepo = { find: jest.fn() };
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
      articleRepo as unknown as EntityRepository<Article>,
      articleSourceRepo as unknown as EntityRepository<ArticleSource>,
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
      media.perceptualHash = 'dhash64-v1:abcdef0123456789';
      media.ocrText = 'city council approves new light rail line';
      media.ocrConfidence = 0.96;
      media.localFeatures = LOCAL_FEATURES;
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
            perceptualHash: 'dhash64-v1:abcdef0123456789',
            ocrText: 'city council approves new light rail line',
            ocrConfidence: 0.96,
            localFeatures: LOCAL_FEATURES,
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

  describe('listItemsForSources', () => {
    const since = new Date('2026-12-15T00:00:00.000Z');
    const snapshot = {
      status: 'failed' as const,
      canonicalUrl: null,
      finalUrl: null,
      title: null,
      siteName: null,
      author: null,
      publishedAt: null,
      text: null,
      truncated: false,
      images: [],
      failureCode: 'missing_url' as const,
      contentHash: null,
    };

    it('returns Reddit posts with authors, comments, media and a fault-tolerant URL', async () => {
      const post1 = new Post(
        'sub-1',
        'reddit-p1',
        'First post',
        'First body',
        12,
        new Date('2026-12-16T10:00:00.000Z'),
        new Date('2026-12-16T10:30:00.000Z'),
        'post-1',
      );
      post1.author = 'alice';
      post1.url =
        'https://www.reddit.com/r/AskReddit/comments/reddit-p1/custom/';
      post1.kind = 'image';
      post1.linkSnapshot = snapshot;
      Object.defineProperty(post1, 'media', {
        value: {
          getItems: () => [
            new PostMedia(
              'post-1',
              0,
              'image',
              'https://i.redd.it/a.png',
              'reddit/images/hash.png',
              'abc',
              100,
              200,
              'stored',
              'media-1',
            ),
          ],
        },
      });
      const post2 = new Post(
        'sub-1',
        'reddit-p2',
        'Second post',
        'Second body',
        3,
        new Date('2026-12-16T11:00:00.000Z'),
        new Date('2026-12-16T11:30:00.000Z'),
        'post-2',
      );
      post2.author = '[deleted]';
      post2.kind = 'text';
      const comment1 = new Comment(
        'post-1',
        'reddit-c1',
        'First comment',
        4,
        null,
        false,
        new Date('2026-12-16T10:05:00.000Z'),
        'comment-1',
      );
      comment1.author = 'carol';
      const comment2 = new Comment(
        'post-2',
        'reddit-c2',
        'Second comment',
        1,
        null,
        false,
        new Date('2026-12-16T11:05:00.000Z'),
        'comment-2',
      );
      comment2.author = 'bob';
      postRepo.find.mockResolvedValue([post2, post1]);
      commentRepo.find.mockResolvedValue([comment2, comment1]);
      subredditRepo.find.mockResolvedValue([
        new Subreddit('AskReddit', 'sub-1'),
      ]);

      const items = await service.listItemsForSources(
        [
          { kind: 'reddit', id: 'sub-1' },
          { kind: 'reddit', id: 'sub-1' },
        ],
        since,
      );

      expect(postRepo.find).toHaveBeenCalledWith(
        {
          subredditId: { $in: ['sub-1'] },
          redditCreatedAt: { $gte: since },
        },
        { populate: ['media'] },
      );
      expect(commentRepo.find).toHaveBeenCalledWith({
        postId: { $in: ['post-1', 'post-2'] },
      });
      expect(subredditRepo.find).toHaveBeenCalledWith({
        id: { $in: ['sub-1'] },
      });
      expect(articleSourceRepo.find).not.toHaveBeenCalled();
      expect(articleRepo.find).not.toHaveBeenCalled();
      expect(items).toEqual([
        {
          kind: 'reddit_post',
          itemId: 'post-1',
          source: { kind: 'reddit', id: 'sub-1' },
          title: 'First post',
          url: 'https://www.reddit.com/r/AskReddit/comments/reddit-p1/custom/',
          author: 'alice',
          publishedAt: new Date('2026-12-16T10:00:00.000Z'),
          material: {
            postKind: 'image',
            body: 'First body',
            comments: [
              {
                id: 'comment-1',
                redditId: 'reddit-c1',
                author: 'carol',
                body: 'First comment',
                score: 4,
                publishedAt: new Date('2026-12-16T10:05:00.000Z'),
                parentRedditId: null,
                isOp: false,
              },
            ],
            linkSnapshot: snapshot,
            media: [
              {
                id: 'media-1',
                position: 0,
                mediaKind: 'image',
                sourceUrl: 'https://i.redd.it/a.png',
                storedPath: 'reddit/images/hash.png',
                sha256: 'abc',
                width: 100,
                height: 200,
                fetchStatus: 'stored',
                perceptualHash: null,
                ocrText: null,
                ocrConfidence: null,
                localFeatures: null,
              },
            ],
          },
        },
        {
          kind: 'reddit_post',
          itemId: 'post-2',
          source: { kind: 'reddit', id: 'sub-1' },
          title: 'Second post',
          url: 'https://www.reddit.com/r/askreddit/comments/reddit-p2',
          author: '[deleted]',
          publishedAt: new Date('2026-12-16T11:00:00.000Z'),
          material: {
            postKind: 'text',
            body: 'Second body',
            comments: [
              {
                id: 'comment-2',
                redditId: 'reddit-c2',
                author: 'bob',
                body: 'Second comment',
                score: 1,
                publishedAt: new Date('2026-12-16T11:05:00.000Z'),
                parentRedditId: null,
                isOp: false,
              },
            ],
            linkSnapshot: null,
            media: [],
          },
        },
      ]);
    });

    it('returns each RSS article once through its article-source join', async () => {
      const article1 = new Article(
        'https://example.com/a1',
        'RSS one',
        'Summary one',
        'Content one',
        'Example News',
        'Ada',
        new Date('2026-12-16T08:00:00.000Z'),
        new Date('2026-12-16T09:00:00.000Z'),
        'article-1',
      );
      const article2 = new Article(
        'https://example.com/a2',
        'RSS two',
        'Summary two',
        null,
        'Other Paper',
        null,
        new Date('2026-12-16T10:00:00.000Z'),
        new Date('2026-12-16T10:30:00.000Z'),
        'article-2',
      );
      articleSourceRepo.find.mockResolvedValue([
        new ArticleSource(
          'article-1',
          'feed-2',
          'guid-2',
          'https://example.com/a1?feed=2',
          new Date('2026-12-16T09:00:00.000Z'),
          'source-1',
        ),
        new ArticleSource(
          'article-1',
          'feed-1',
          'guid-1',
          'https://example.com/a1',
          new Date('2026-12-16T09:01:00.000Z'),
          'source-2',
        ),
        new ArticleSource(
          'article-2',
          'feed-2',
          'guid-3',
          'https://example.com/a2',
          new Date('2026-12-16T10:00:00.000Z'),
          'source-3',
        ),
      ]);
      articleRepo.find.mockResolvedValue([article2, article1]);

      const items = await service.listItemsForSources(
        [
          { kind: 'rss', id: 'feed-2' },
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ],
        since,
      );

      expect(articleSourceRepo.find).toHaveBeenCalledWith({
        rssFeedId: { $in: ['feed-1', 'feed-2'] },
      });
      expect(articleRepo.find).toHaveBeenCalledWith({
        id: { $in: ['article-1', 'article-2'] },
        publishedAt: { $gte: since },
      });
      expect(postRepo.find).not.toHaveBeenCalled();
      expect(commentRepo.find).not.toHaveBeenCalled();
      expect(subredditRepo.find).not.toHaveBeenCalled();
      expect(items).toEqual([
        {
          kind: 'rss_article',
          itemId: 'article-1',
          source: { kind: 'rss', id: 'feed-1' },
          title: 'RSS one',
          url: 'https://example.com/a1',
          author: 'Ada',
          publishedAt: new Date('2026-12-16T08:00:00.000Z'),
          material: {
            summary: 'Summary one',
            content: 'Content one',
            publication: 'Example News',
          },
        },
        {
          kind: 'rss_article',
          itemId: 'article-2',
          source: { kind: 'rss', id: 'feed-2' },
          title: 'RSS two',
          url: 'https://example.com/a2',
          author: null,
          publishedAt: new Date('2026-12-16T10:00:00.000Z'),
          material: {
            summary: 'Summary two',
            content: null,
            publication: 'Other Paper',
          },
        },
      ]);
    });

    it('does nothing for an empty source list', async () => {
      await expect(service.listItemsForSources([], since)).resolves.toEqual([]);

      expect(postRepo.find).not.toHaveBeenCalled();
      expect(commentRepo.find).not.toHaveBeenCalled();
      expect(subredditRepo.find).not.toHaveBeenCalled();
      expect(articleSourceRepo.find).not.toHaveBeenCalled();
      expect(articleRepo.find).not.toHaveBeenCalled();
    });
  });
});
