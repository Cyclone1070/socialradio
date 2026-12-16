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

describe('ContentController', () => {
  let controller: ContentController;

  const mockScraperService = {
    cleanupOldData: jest.fn(),
    setSubredditCommentSort: jest.fn(),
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
});
