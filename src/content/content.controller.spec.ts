import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { ContentController } from './content.controller';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import {
  SubredditSchema,
  PostSchema,
} from '../infrastructure/database/schemas/content.schema';
import { JwtAuthGuard, RolesGuard } from '../infrastructure/auth';
import { RssFeedService } from './rss-feed.service';
import { Subreddit } from './entities/subreddit.entity';
import { RssCollectorService } from './rss-collector.service';
import { RssFeed } from './entities/rss-feed.entity';
import { ContentContract } from './content.contract';

describe('ContentController', () => {
  let controller: ContentController;

  const mockScraperService = {
    cleanupOldData: jest.fn(),
    setSubredditCommentSort: jest.fn(),
    validateSubreddit: jest.fn(),
    ensureSubreddit: jest.fn(),
    deleteSubreddit: jest.fn(),
  };

  const mockScrapeQueue = {
    enqueue: jest.fn(),
    status: jest.fn(),
  };

  const mockSubredditRepo = {
    findAll: jest.fn(),
  };

  const mockPostRepo = {
    count: jest.fn(),
  };

  const mockRssFeedService = {
    create: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  };

  const mockContentContract = {
    listSources: jest.fn(),
  };

  const mockRssCollectorService = {
    collectFeed: jest.fn(),
  };

  beforeEach(async () => {
    const mockGuard = {
      canActivate: jest.fn(() => true),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ContentController],
      providers: [
        { provide: ScraperService, useValue: mockScraperService },
        { provide: ScrapeQueueService, useValue: mockScrapeQueue },
        {
          provide: getRepositoryToken(SubredditSchema),
          useValue: mockSubredditRepo,
        },
        { provide: getRepositoryToken(PostSchema), useValue: mockPostRepo },
        { provide: RssFeedService, useValue: mockRssFeedService },
        { provide: RssCollectorService, useValue: mockRssCollectorService },
        { provide: ContentContract, useValue: mockContentContract },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(mockGuard)
      .overrideGuard(RolesGuard)
      .useValue(mockGuard)
      .compile();

    controller = module.get<ContentController>(ContentController);
    jest.clearAllMocks();
  });

  describe('scrape', () => {
    it('should enqueue the subreddit and return the job id', async () => {
      mockScrapeQueue.enqueue.mockResolvedValue({ id: 'job-1' });

      const result = await controller.scrape({
        subredditName: 'AskReddit',
      });

      expect(result).toEqual({ jobId: 'job-1' });
      expect(mockScrapeQueue.enqueue).toHaveBeenCalledWith('askreddit');
    });
  });

  describe('scrapeStatus', () => {
    it('returns the queue job state', async () => {
      const job = {
        id: 'job-1',
        subreddit: 'askreddit',
        state: 'done',
        attempts: 1,
        runAt: new Date(),
        lastError: null,
        finishedAt: new Date(),
      };
      mockScrapeQueue.status.mockResolvedValue(job);

      await expect(controller.scrapeStatus('job-1')).resolves.toEqual(job);
      expect(mockScrapeQueue.status).toHaveBeenCalledWith('job-1');
    });

    it('is a 404 for an unknown job', async () => {
      mockScrapeQueue.status.mockResolvedValue(null);
      await expect(controller.scrapeStatus('missing')).rejects.toThrow(
        'scrape job not found',
      );
    });
  });

  describe('cleanCache', () => {
    it('should trigger cleanupOldData on scraper service', async () => {
      mockScraperService.cleanupOldData.mockResolvedValue(undefined);

      await controller.cleanCache();

      expect(mockScraperService.cleanupOldData).toHaveBeenCalled();
    });
  });

  describe('getSubreddits', () => {
    it('should return list of subreddits with post counts', async () => {
      const subs = [
        {
          id: 'sub-1',
          name: 'news',
          lastScrapedAt: new Date(),
          commentSort: 'top',
        },
        {
          id: 'sub-2',
          name: 'pics',
          lastScrapedAt: null,
          commentSort: 'controversial',
        },
      ];
      mockSubredditRepo.findAll.mockResolvedValue(subs);
      mockPostRepo.count.mockResolvedValueOnce(10).mockResolvedValueOnce(0);

      const result = await controller.getSubreddits();

      expect(mockSubredditRepo.findAll).toHaveBeenCalled();
      expect(mockPostRepo.count).toHaveBeenNthCalledWith(1, {
        subredditId: 'sub-1',
      });
      expect(mockPostRepo.count).toHaveBeenNthCalledWith(2, {
        subredditId: 'sub-2',
      });
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        id: 'sub-1',
        name: 'news',
        lastScrapedAt: subs[0].lastScrapedAt,
        postCount: 10,
        commentSort: 'top',
      });
      expect(result[1]).toEqual({
        id: 'sub-2',
        name: 'pics',
        lastScrapedAt: null,
        postCount: 0,
        commentSort: 'controversial',
      });
    });
  });

  describe('updateSubreddit', () => {
    it('updates the comment order and returns the saved source', async () => {
      const updated = {
        id: 'sub-1',
        name: 'askreddit',
        commentSort: 'controversial',
      };
      mockScraperService.setSubredditCommentSort.mockResolvedValue(updated);

      const result = await controller.updateSubreddit('  AskReddit  ', {
        commentSort: 'controversial',
      });

      expect(result).toEqual({
        id: 'sub-1',
        name: 'askreddit',
        commentSort: 'controversial',
      });
      expect(mockScraperService.setSubredditCommentSort).toHaveBeenCalledWith(
        'askreddit',
        'controversial',
      );
    });

    it('is a 404 for an unknown source', async () => {
      mockScraperService.setSubredditCommentSort.mockResolvedValue(null);

      await expect(
        controller.updateSubreddit('missing', { commentSort: 'top' }),
      ).rejects.toThrow('subreddit not found');
    });
  });

  describe('getSources', () => {
    it('returns the unified source list from the content contract', async () => {
      const sources = [
        {
          kind: 'reddit' as const,
          id: 'sub-1',
          name: 'askreddit',
          url: 'https://www.reddit.com/r/askreddit',
        },
        {
          kind: 'rss' as const,
          id: 'feed-1',
          name: 'Example News',
          url: 'https://example.com/feed.xml',
        },
      ];
      mockContentContract.listSources.mockResolvedValue(sources);

      await expect(controller.getSources()).resolves.toEqual(sources);
    });
  });

  describe('createRssFeed', () => {
    it('creates a feed and returns its response fields', async () => {
      const createdAt = new Date('2026-12-01T00:00:00.000Z');
      const feed = new RssFeed(
        'Example News',
        'https://example.com/feed.xml',
        'feed-1',
        createdAt,
      );
      feed.lastFetchedAt = new Date('2026-12-16T10:00:00.000Z');
      feed.fetchStartedAt = new Date('2026-12-16T11:00:00.000Z');
      feed.fetchCooldownUntil = new Date('2026-12-16T12:00:00.000Z');
      mockRssFeedService.create.mockResolvedValue(feed);

      const result = await controller.createRssFeed({
        name: 'Example News',
        url: 'https://example.com/feed.xml',
      });

      expect(mockRssFeedService.create).toHaveBeenCalledWith({
        name: 'Example News',
        url: 'https://example.com/feed.xml',
      });
      expect(result).toEqual({
        id: 'feed-1',
        name: 'Example News',
        url: 'https://example.com/feed.xml',
        lastFetchedAt: new Date('2026-12-16T10:00:00.000Z'),
        fetchStartedAt: new Date('2026-12-16T11:00:00.000Z'),
        fetchCooldownUntil: new Date('2026-12-16T12:00:00.000Z'),
        createdAt,
      });
    });
  });

  describe('updateRssFeed', () => {
    it('updates a feed and returns its response fields', async () => {
      const createdAt = new Date('2026-12-01T00:00:00.000Z');
      const feed = new RssFeed(
        'Renamed',
        'https://example.com/new.xml',
        'feed-1',
        createdAt,
      );
      mockRssFeedService.update.mockResolvedValue(feed);

      const result = await controller.updateRssFeed('feed-1', {
        name: 'Renamed',
      });

      expect(mockRssFeedService.update).toHaveBeenCalledWith('feed-1', {
        name: 'Renamed',
      });
      expect(result).toEqual({
        id: 'feed-1',
        name: 'Renamed',
        url: 'https://example.com/new.xml',
        lastFetchedAt: null,
        fetchStartedAt: null,
        fetchCooldownUntil: null,
        createdAt,
      });
    });
  });

  describe('deleteRssFeed', () => {
    it('deletes the feed through the service', async () => {
      mockRssFeedService.remove.mockResolvedValue(undefined);

      await expect(controller.deleteRssFeed('feed-1')).resolves.toBeUndefined();
      expect(mockRssFeedService.remove).toHaveBeenCalledWith('feed-1');
    });
  });

  describe('createSubreddit', () => {
    it('validates, creates and enqueues the first scrape', async () => {
      const created = new Subreddit('askreddit', 'sub-1');
      mockScraperService.validateSubreddit.mockResolvedValue(true);
      mockScraperService.ensureSubreddit.mockResolvedValue(created);
      mockScrapeQueue.enqueue.mockResolvedValue({ id: 'job-2' });

      await expect(
        controller.createSubreddit({ name: 'askreddit' }),
      ).resolves.toEqual({ id: 'sub-1', name: 'askreddit', jobId: 'job-2' });
      expect(mockScraperService.validateSubreddit).toHaveBeenCalledWith(
        'askreddit',
      );
      expect(mockScraperService.ensureSubreddit).toHaveBeenCalledWith(
        'askreddit',
      );
      expect(mockScrapeQueue.enqueue).toHaveBeenCalledWith('askreddit');
    });

    it('rejects a subreddit the fetcher does not recognise without creating it', async () => {
      mockScraperService.validateSubreddit.mockResolvedValue(false);

      await expect(
        controller.createSubreddit({ name: 'missing' }),
      ).rejects.toThrow('subreddit not found');
      expect(mockScraperService.ensureSubreddit).not.toHaveBeenCalled();
      expect(mockScrapeQueue.enqueue).not.toHaveBeenCalled();
    });
  });

  describe('deleteSubreddit', () => {
    it('normalizes the name and deletes an existing source', async () => {
      mockScraperService.deleteSubreddit.mockResolvedValue(true);

      await expect(
        controller.deleteSubreddit('  AskReddit  '),
      ).resolves.toBeUndefined();
      expect(mockScraperService.deleteSubreddit).toHaveBeenCalledWith(
        'askreddit',
      );
    });

    it('is a 404 for an unknown source', async () => {
      mockScraperService.deleteSubreddit.mockResolvedValue(false);

      await expect(controller.deleteSubreddit('missing')).rejects.toThrow(
        'subreddit not found',
      );
    });

    it('lets a conflict from an attached source surface as 409', async () => {
      const conflict = new Error('attached to a line-up slot');
      mockScraperService.deleteSubreddit.mockRejectedValue(conflict);

      await expect(controller.deleteSubreddit('askreddit')).rejects.toBe(
        conflict,
      );
    });
  });

  describe('fetchRssFeed', () => {
    it('forces an immediate collection through the collector', async () => {
      const result = { status: 'collected' as const, articlesStored: 2 };
      mockRssCollectorService.collectFeed.mockResolvedValue(result);

      await expect(controller.fetchRssFeed('feed-1')).resolves.toEqual(result);
      expect(mockRssCollectorService.collectFeed).toHaveBeenCalledWith(
        'feed-1',
        { force: true },
      );
    });
  });
});
