import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager, FilterQuery } from '@mikro-orm/postgresql';
import { PinoLogger } from 'nestjs-pino';
import { ConflictException } from '@nestjs/common';
import {
  ScraperService,
  SCRAPE_WINDOW_MS,
  CLAIM_TICK_MS,
  RUN_CAP_MS,
} from './scraper.service';
import { RedditScraperService } from './reddit-scraper.service';
import { RedditMaterialService } from './reddit-material.service';
import { Subreddit } from './entities/subreddit.entity';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { PostMedia } from './entities/post-media.entity';
import { RedditFetcherContractError } from './dto/reddit-fetcher.dto';
import {
  SubredditSchema,
  PostSchema,
  CommentSchema,
} from '../infrastructure/database/schemas/content.schema';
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

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function flattenPersisted(entities: unknown[]): unknown[] {
  const flat: unknown[] = [];
  for (const entity of entities) {
    if (isUnknownArray(entity)) flat.push(...entity);
    else flat.push(entity);
  }
  return flat;
}

describe('ScraperService', () => {
  let service: ScraperService;

  const mockSubredditRepo = {
    findOne: jest.fn(),
    nativeDelete: jest.fn(),
    nativeUpdate: jest.fn<
      Promise<number>,
      [Record<string, unknown>, Record<string, unknown>]
    >(),
  };

  const mockPostRepo = {
    findOne: jest.fn(),
    nativeDelete: jest.fn(),
  };

  const mockCommentRepo = {};

  type CommentUpsertOptions = {
    onConflictFields: string[];
    onConflictAction: string;
    onConflictMergeFields: string[];
  };

  const mockEntityManager = {
    persist: jest.fn().mockReturnThis(),
    flush: jest.fn(),
    upsert: jest.fn().mockResolvedValue(undefined),
    upsertMany: jest
      .fn<Promise<Comment[]>, [unknown, Comment[], CommentUpsertOptions]>()
      .mockResolvedValue([]),
    transactional: jest.fn(),
  };
  mockEntityManager.transactional.mockImplementation(
    async (cb: (em: typeof mockEntityManager) => Promise<unknown>) =>
      cb(mockEntityManager),
  );

  const mockRedditScraper = {
    fetchTopPosts: jest.fn(),
    fetchPostComments: jest.fn(),
    exists: jest.fn(),
  };

  const mockRedditMaterialService = {
    prepareForPost: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScraperService,
        {
          provide: getRepositoryToken(SubredditSchema),
          useValue: mockSubredditRepo,
        },
        { provide: getRepositoryToken(PostSchema), useValue: mockPostRepo },
        {
          provide: getRepositoryToken(CommentSchema),
          useValue: mockCommentRepo,
        },
        { provide: EntityManager, useValue: mockEntityManager },
        { provide: RedditScraperService, useValue: mockRedditScraper },
        {
          provide: RedditMaterialService,
          useValue: mockRedditMaterialService,
        },
      ],
    }).compile();

    service = module.get<ScraperService>(ScraperService);
    jest.clearAllMocks();
    mockEntityManager.persist.mockReturnThis();
    // A claim is free unless a test says otherwise: one statement either takes it
    // or reports that someone else holds it.
    mockSubredditRepo.nativeUpdate.mockResolvedValue(1);
    mockRedditMaterialService.prepareForPost.mockResolvedValue({
      linkUrl: null,
      linkSnapshot: null,
      media: [],
    });
  });

  describe('scrapeSubreddit', () => {
    it('writes a post and its comments as one unit', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p1',
            title: 'T 1',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p1',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 1 });
      // A post stored without its comments is skipped by every later scrape, so
      // it stays empty forever. Both rows commit together or neither does.
      expect(mockEntityManager.transactional).toHaveBeenCalledTimes(1);
      expect(mockEntityManager.upsertMany).toHaveBeenCalledTimes(1);
    });

    it('skips posts the fetcher marked deleted or removed before fetching comments', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: '1io76zy',
            title: '[deleted by user]',
            selftext: '',
            author: '[deleted]',
            score: 0,
            created_utc: 1739408857,
          },
          {
            id: '1yh6f0m',
            title: 'What’s a bad career to enter right now?',
            selftext: '',
            author: '[deleted]',
            score: 10615,
            created_utc: 1796865689,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: '1yh6f0m_c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_1yh6f0m',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 1 });
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(1);
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        'AskReddit',
        '1yh6f0m',
        { commentSort: 'top' },
      );
      expect(mockPostRepo.findOne).toHaveBeenCalledTimes(1);
    });

    it("reads comments in the source's configured order", async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
        commentSort: 'controversial',
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p1',
            title: 'T 1',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p1',
          created_utc: 1719999999,
        },
      ]);

      await service.scrapeSubreddit('AskReddit');

      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        'AskReddit',
        'p1',
        { commentSort: 'controversial' },
      );
    });

    it('carries on when another run already stored the same post', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p1',
            title: 'T 1',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
          },
          {
            id: 'p2',
            title: 'T 2',
            selftext: '',
            author: 'op',
            score: 9,
            created_utc: 1719999999,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p1',
          created_utc: 1719999999,
        },
      ]);
      mockEntityManager.transactional.mockRejectedValueOnce(
        Object.assign(
          new Error('duplicate key value violates unique constraint'),
          { code: '23505' },
        ),
      );

      const result = await service.scrapeSubreddit('AskReddit');

      // Losing the race for one post must not take the whole walk down.
      expect(result).toEqual({ scrapedPostsCount: 1 });
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(2);
    });

    it('marks the walk failed when a post comment fetch fails, without refreshing lastScrapedAt', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p1',
            title: 'T 1',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
          },
          {
            id: 'p2',
            title: 'T 2',
            selftext: '',
            author: 'op',
            score: 9,
            created_utc: 1719999999,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments
        .mockRejectedValueOnce(new Error('comment render failed'))
        .mockResolvedValueOnce([
          {
            id: 'c2',
            body: 'hello '.repeat(3100).trim(),
            author: 'user',
            score: 10,
            parent_id: 't3_p2',
            created_utc: 1719999999,
          },
        ]);

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 1, failed: true });
      expect(subEntity.lastScrapedAt).toBeNull();
    });

    it('skips the walk when another run holds the claim', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      // The atomic take matched no row: the claim is live elsewhere.
      mockSubredditRepo.nativeUpdate.mockResolvedValueOnce(0);

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 0, claimHeld: true });
      expect(mockRedditScraper.fetchTopPosts).not.toHaveBeenCalled();
    });

    it('records who holds the claim and releases only its own', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        after: null,
        isInvalid: false,
      });

      await service.scrapeSubreddit('AskReddit');

      const [take] = mockSubredditRepo.nativeUpdate.mock.calls;
      // Taking it: one statement, winner's id recorded alongside the timestamp.
      expect(take[0]).toMatchObject({ id: 'sub-uuid' });
      expect(take[1].scrapeStartedAt).toBeInstanceOf(Date);
      expect(typeof take[1].scrapeClaimId).toBe('string');
      // Releasing it: never clears a claim someone else now holds, so a run that
      // lost its claim cannot hand the subreddit to a third run by accident.
      const release = mockSubredditRepo.nativeUpdate.mock.calls.at(-1)!;
      expect(release[0]).toEqual({
        id: 'sub-uuid',
        scrapeClaimId: take[1].scrapeClaimId,
      });
      expect(release[1]).toEqual({
        scrapeStartedAt: null,
        scrapeClaimId: null,
      });
    });

    it('stops the walk when the run reaches its time cap', async () => {
      jest.useFakeTimers();
      try {
        const subEntity = Object.assign(new Subreddit(), {
          id: 'sub-uuid',
          name: 'AskReddit',
          lastScrapedAt: null,
        });
        jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
        mockSubredditRepo.findOne.mockResolvedValue(subEntity);
        mockPostRepo.findOne.mockResolvedValue(null);
        mockRedditScraper.fetchTopPosts.mockResolvedValue({
          posts: [
            {
              id: 'p1',
              title: 'T 1',
              selftext: '',
              author: 'op',
              score: 10,
              created_utc: 1719999999,
            },
            {
              id: 'p2',
              title: 'T 2',
              selftext: '',
              author: 'op',
              score: 9,
              created_utc: 1719999999,
            },
            {
              id: 'p3',
              title: 'T 3',
              selftext: '',
              author: 'op',
              score: 8,
              created_utc: 1719999999,
            },
          ],
          after: null,
          isInvalid: false,
        });
        const comment = () => [
          {
            id: 'c1',
            body: 'hello '.repeat(3100).trim(),
            author: 'user',
            score: 10,
            parent_id: 't3_p1',
            created_utc: 1719999999,
          },
        ];
        let fetches = 0;
        mockRedditScraper.fetchPostComments.mockImplementation(
          () =>
            new Promise((resolve) => {
              fetches++;
              // The run has to still be working when the lease changes its mind, so
              // the second fetch resolves only after that beat has fired.
              setTimeout(
                () => resolve(comment()),
                fetches === 1 ? 1_000 : RUN_CAP_MS + 30_000,
              );
            }),
        );
        const walk = service.scrapeSubreddit('AskReddit');
        await jest.advanceTimersByTimeAsync(RUN_CAP_MS + 2 * CLAIM_TICK_MS);
        const result = await walk;

        // The third post is never fetched: the run stopped the moment it knew.
        expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(2);
        expect(result.scrapedPostsCount).toBe(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('stops the walk when another run takes the claim from us', async () => {
      jest.useFakeTimers();
      try {
        const subEntity = Object.assign(new Subreddit(), {
          id: 'sub-uuid',
          name: 'AskReddit',
          lastScrapedAt: null,
        });
        jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
        mockSubredditRepo.findOne.mockResolvedValue(subEntity);
        mockPostRepo.findOne.mockResolvedValue(null);
        mockRedditScraper.fetchTopPosts.mockResolvedValue({
          posts: [
            {
              id: 'p1',
              title: 'T 1',
              selftext: '',
              author: 'op',
              score: 10,
              created_utc: 1719999999,
            },
            {
              id: 'p2',
              title: 'T 2',
              selftext: '',
              author: 'op',
              score: 9,
              created_utc: 1719999999,
            },
            {
              id: 'p3',
              title: 'T 3',
              selftext: '',
              author: 'op',
              score: 8,
              created_utc: 1719999999,
            },
          ],
          after: null,
          isInvalid: false,
        });
        const comment = () => [
          {
            id: 'c1',
            body: 'hello '.repeat(3100).trim(),
            author: 'user',
            score: 10,
            parent_id: 't3_p1',
            created_utc: 1719999999,
          },
        ];
        let fetches = 0;
        mockRedditScraper.fetchPostComments.mockImplementation(
          () =>
            new Promise((resolve) => {
              fetches++;
              // The run has to still be working when the lease changes its mind, so
              // the second fetch resolves only after that beat has fired.
              setTimeout(
                () => resolve(comment()),
                fetches === 1 ? 1_000 : 2 * CLAIM_TICK_MS,
              );
            }),
        );
        mockSubredditRepo.nativeUpdate
          .mockResolvedValueOnce(1)
          .mockResolvedValue(0);
        const walk = service.scrapeSubreddit('AskReddit');
        await jest.advanceTimersByTimeAsync(4 * CLAIM_TICK_MS);
        const result = await walk;

        // The third post is never fetched: the run stopped the moment it knew.
        expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(2);
        expect(result.scrapedPostsCount).toBe(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('adopts the row another run created for a brand-new subreddit', async () => {
      // Nobody has this subreddit yet, and by the time we look again another run's
      // row is there - which is exactly what losing the insert race leaves behind.
      const winner = Object.assign(new Subreddit(), {
        id: 'sub-winner',
        name: 'brandnew',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winner);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        after: null,
        isInvalid: false,
      });

      const result = await service.scrapeSubreddit('BrandNew');

      expect(result).toEqual({ scrapedPostsCount: 0 });
      // Looked up by the name the row is actually stored under: the setter lowercases
      // and trims, so searching for the raw input would miss an existing row and try
      // to create it a second time.
      expect(mockSubredditRepo.findOne).toHaveBeenNthCalledWith(1, {
        name: 'brandnew',
      });
      // The write tolerates losing the race instead of throwing, so the run carries on.
      expect(mockEntityManager.upsert).toHaveBeenCalledWith(
        Subreddit,
        { name: 'brandnew' },
        { onConflictFields: ['name'], onConflictAction: 'ignore' },
      );
      // The claim goes to the row that exists, not to one this run invented.
      const [criteria] = mockSubredditRepo.nativeUpdate.mock.calls[0];
      expect(criteria).toMatchObject({ id: 'sub-winner' });
    });

    it("stops the walk when a page repeats the previous page's first post id (guard)", async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const makePage = (firstId: string, after: string | null) => ({
        posts: [firstId, `${firstId}b`, `${firstId}c`].map((id, i) => ({
          id,
          title: `T ${i}`,
          selftext: '',
          author: 'op',
          score: 10,
          created_utc: 1719999999,
        })),
        after,
        isInvalid: false,
      });
      mockRedditScraper.fetchTopPosts
        .mockResolvedValueOnce(makePage('loop1', 't3_1'))
        .mockResolvedValueOnce(makePage('loop1', 't3_2'));
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 6 });
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(2);
      expect(cleanupSpy).toHaveBeenCalled();
    });

    it('stops on pool exhaustion: after: null on page 1 → no second call', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const rawPosts = Array.from({ length: 3 }, (_, i) => ({
        id: `p${i + 1}`,
        title: `T ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: rawPosts,
        after: null,
        isInvalid: false,
      });
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 3 });
      expect(cleanupSpy).toHaveBeenCalled();
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(1);
    });

    it('keeps walking when page 1 is all duplicates: dedup never stops the walk', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const dupPage = Array.from({ length: 3 }, (_, i) => ({
        id: `dup${i + 1}`,
        title: `Dup ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      const freshPage = [
        {
          id: 'fresh',
          title: 'Fresh',
          selftext: '',
          author: 'op',
          score: 10,
          created_utc: 1719999999,
        },
      ];
      mockRedditScraper.fetchTopPosts
        .mockResolvedValueOnce({
          posts: dupPage,
          after: 't3_x',
          isInvalid: false,
        })
        .mockResolvedValueOnce({
          posts: freshPage,
          after: null,
          isInvalid: false,
        });
      mockPostRepo.findOne.mockImplementation((q: { redditId: string }) =>
        q.redditId === 'fresh' ? null : { id: 'existing' },
      );
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 1 });
      expect(cleanupSpy).toHaveBeenCalled();
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(2);
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenNthCalledWith(
        2,
        subName,
        {
          limit: 100,
          after: 't3_x',
        },
      );
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(1);
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        subName,
        'fresh',
        { commentSort: 'top' },
      );
    });

    it('stops the walk when a page fails mid-walk: partials kept, sub not deleted', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const page1 = Array.from({ length: 5 }, (_, i) => ({
        id: `p${i + 1}`,
        title: `T ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      mockRedditScraper.fetchTopPosts
        .mockResolvedValueOnce({
          posts: page1,
          after: 't3_x',
          isInvalid: false,
        })
        .mockRejectedValueOnce(
          new Error('reddit-fetcher /top-posts/AskReddit failed: 502'),
        );
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 5, failed: true });
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(2);
      expect(mockSubredditRepo.nativeDelete).not.toHaveBeenCalled();
      expect(cleanupSpy).toHaveBeenCalled();
      expect(subEntity.lastScrapedAt).toBeNull();
    });

    it('stops quietly when the very first page fails: 0 saved, sub kept, no throw', async () => {
      const subName = 'downSub';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'down-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockRedditScraper.fetchTopPosts.mockRejectedValue(
        new Error('reddit-fetcher /top-posts/downSub failed: 502'),
      );

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0, failed: true });
      expect(mockSubredditRepo.nativeDelete).not.toHaveBeenCalled();
    });

    it('walks to the next page while under 20: page 2 is fetched with after=t3_x, exactly 2 calls', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const page1 = Array.from({ length: 5 }, (_, i) => ({
        id: `p${i + 1}`,
        title: `T ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      const page2 = Array.from({ length: 20 }, (_, i) => ({
        id: `q${i + 1}`,
        title: `Q ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      mockRedditScraper.fetchTopPosts
        .mockResolvedValueOnce({
          posts: page1,
          after: 't3_x',
          isInvalid: false,
        })
        .mockResolvedValueOnce({
          posts: page2,
          after: null,
          isInvalid: false,
        });
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 20 });
      expect(cleanupSpy).toHaveBeenCalled();
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(2);
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenNthCalledWith(
        1,
        subName,
        { limit: 100 },
      );
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenNthCalledWith(
        2,
        subName,
        { limit: 100, after: 't3_x' },
      );
    });

    it('counts duplicates toward the 100-candidate budget and reads no comments for them', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });
      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);
      const infoSpy = jest
        .spyOn(PinoLogger.prototype, 'info')
        .mockImplementation(() => {});

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      const duplicates = Array.from({ length: 100 }, (_, i) => ({
        id: `dup${i + 1}`,
        title: `Dup ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: duplicates,
        after: null,
        isInvalid: false,
      });
      mockPostRepo.findOne.mockResolvedValue({ id: 'existing' });

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0 });
      expect(mockRedditScraper.fetchPostComments).not.toHaveBeenCalled();
      expect(cleanupSpy).toHaveBeenCalled();
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          considered: 100,
          saved: 0,
          stopReason: 'considered-100',
        }),
        'scrape walk finished',
      );
    });

    it('stops mid-page at the 20th save: 20 comment fetches, one page, post 21 untouched', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const rawPosts = Array.from({ length: 25 }, (_, i) => ({
        id: `post${i + 1}`,
        title: `Title ${i + 1}`,
        selftext: `Body ${i + 1}`,
        author: `op${i + 1}`,
        score: 100 + i,
        created_utc: 1719999999,
      }));
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: rawPosts,
        after: 't3_x',
        isInvalid: false,
      });
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 20 });
      expect(cleanupSpy).toHaveBeenCalled();
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledTimes(1);
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledTimes(20);
      expect(mockRedditScraper.fetchPostComments).not.toHaveBeenCalledWith(
        subName,
        'post21',
        { commentSort: 'top' },
      );
      const savedPosts = (
        mockEntityManager.persist.mock.calls as Array<[unknown]>
      )
        .map((c) => c[0])
        .filter((entity): entity is Post => entity instanceof Post);
      expect(savedPosts).toHaveLength(20);
      expect(savedPosts[19].redditId).toBe('post20');
    });

    it('should scrape new posts and comments, filtering out posts with under 3000 words and capping at 20 saved posts', async () => {
      const subName = 'AskReddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      const cleanupSpy = jest
        .spyOn(service, 'cleanupOldData')
        .mockResolvedValue(undefined);

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const rawPosts = [
        {
          id: 'post1',
          title: 'Title 1',
          selftext: 'Body 1',
          author: 'op1',
          score: 100,
          created_utc: 1719999999,
        },
        {
          id: 'post2',
          title: 'Title 2',
          selftext: 'Body 2',
          author: 'op2',
          score: 200,
          created_utc: 1719999999,
        },
        {
          id: 'post3',
          title: 'Title 3',
          selftext: 'Body 3',
          author: 'op3',
          score: 300,
          created_utc: 1719999999,
        },
      ];
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: rawPosts,
        isInvalid: false,
      });
      mockPostRepo.findOne.mockResolvedValue(null);

      const post1Comments = [
        {
          id: 'c1',
          body: 'hello '.repeat(2200).trim(),
          author: 'user1',
          score: 10,
          parent_id: 't3_post1',
          created_utc: 1719999999,
        },
      ];
      const post2Comments = [
        {
          id: 'c2',
          body: 'hello '.repeat(1500).trim(),
          author: 'user2',
          score: 10,
          parent_id: 't3_post2',
          created_utc: 1719999999,
        },
      ];
      const post3Comments = [
        {
          id: 'c3',
          body: 'hello '.repeat(3200).trim(),
          author: 'user3',
          score: 10,
          parent_id: 't3_post3',
          created_utc: 1719999999,
        },
      ];

      mockRedditScraper.fetchPostComments.mockImplementation((_sub, postId) => {
        if (postId === 'post1') return Promise.resolve(post1Comments);
        if (postId === 'post2') return Promise.resolve(post2Comments);
        if (postId === 'post3') return Promise.resolve(post3Comments);
        return Promise.resolve([]);
      });

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 1 });
      expect(cleanupSpy).toHaveBeenCalled();
      expect(mockRedditScraper.exists).not.toHaveBeenCalled();
      // Searched by the name the row is stored under, not the raw input: the setter
      // trims and lowercases, so looking up 'AskReddit' would miss the row written for
      // 'askreddit' and then collide with it on insert.
      expect(mockSubredditRepo.findOne).toHaveBeenCalledWith({
        name: subEntity.name,
      });

      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalledWith(subName, {
        limit: 100,
      });

      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        subName,
        'post1',
        { commentSort: 'top' },
      );
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        subName,
        'post2',
        { commentSort: 'top' },
      );
      expect(mockRedditScraper.fetchPostComments).toHaveBeenCalledWith(
        subName,
        'post3',
        { commentSort: 'top' },
      );

      const savedPosts = (
        mockEntityManager.persist.mock.calls as Array<[unknown]>
      )
        .map((call) => call[0])
        .filter((entity): entity is Post => entity instanceof Post);
      const savedPostIds = savedPosts.map((p) => p.redditId);
      expect(savedPostIds).toContain('post3');
      expect(savedPostIds).not.toContain('post1');
      expect(savedPostIds).not.toContain('post2');
    });

    it('should delete subreddit completely when fetchTopPosts reports isInvalid', async () => {
      const subName = 'bannedSub';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'banned-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        isInvalid: true,
      });

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0 });
      expect(mockSubredditRepo.nativeDelete).toHaveBeenCalledWith({
        id: 'banned-uuid',
      });
      expect(mockRedditScraper.exists).not.toHaveBeenCalled();
    });

    it('reports an attached subreddit as a conflict when an invalid page cannot delete it', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'attached-uuid',
        name: 'bannedSub',
        lastScrapedAt: null,
      });
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockSubredditRepo.nativeDelete.mockRejectedValueOnce(
        Object.assign(new Error('fk violation'), { code: '23503' }),
      );
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        after: null,
        isInvalid: true,
      });

      await expect(service.scrapeSubreddit('bannedSub')).rejects.toThrow(
        ConflictException,
      );
      expect(mockSubredditRepo.nativeDelete).toHaveBeenCalledWith({
        id: 'attached-uuid',
      });
    });

    it('treats a contract break like any other failed page: nothing saved, row kept', async () => {
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(
        Object.assign(new Subreddit(), {
          id: 'sub-uuid',
          name: 'askreddit',
          lastScrapedAt: null,
        }),
      );
      mockRedditScraper.fetchTopPosts.mockRejectedValue(
        new RedditFetcherContractError(
          '/top-posts/askreddit',
          'posts.0.title: Invalid input: expected string, received undefined',
        ),
      );

      await service.scrapeSubreddit('askreddit', true);

      // A field renamed upstream must never read as "this subreddit is gone": that
      // deletes the row, so a fetcher change would quietly evict real subreddits.
      expect(mockEntityManager.persist).not.toHaveBeenCalledWith(
        expect.any(Post),
      );
      expect(mockSubredditRepo.nativeDelete).not.toHaveBeenCalled();
    });

    it('merges a re-scrape onto a comment’s score and body only', async () => {
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(
        Object.assign(new Subreddit(), {
          id: 'sub-uuid',
          name: 'askreddit',
          lastScrapedAt: null,
        }),
      );
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p1',
            title: 'T',
            selftext: '',
            author: 'op',
            score: 5,
            created_utc: 1_790_000_000,
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'word '.repeat(3100).trim(),
          author: 'someone',
          score: 7,
          parent_id: 't3_p1',
          created_utc: 1_790_000_000,
        },
      ]);

      await service.scrapeSubreddit('askreddit', true);

      expect(mockEntityManager.upsertMany).toHaveBeenCalledTimes(1);
      const [entity, rows, options] =
        mockEntityManager.upsertMany.mock.calls[0];
      expect(entity).toBe(Comment);
      expect(rows).toHaveLength(1);
      expect(options.onConflictFields).toEqual(['redditId']);
      expect(options.onConflictAction).toBe('merge');
      expect(options.onConflictMergeFields).toEqual(['score', 'body']);
      // A comment id is unique site-wide, so merging post_id would move a stored
      // comment onto whichever post reported that id last.
      expect(options.onConflictMergeFields).not.toContain('postId');
    });

    it('dedupes a scrape whose claim is still live in the database', async () => {
      const subName = 'askreddit';
      const subreddit = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: new Date(Date.now() - 1000),
        scrapeStartedAt: new Date(Date.now() - 10000),
      });
      mockSubredditRepo.findOne.mockResolvedValue(subreddit);
      // Fresh claim in the database: the conditional take matches no row.
      mockSubredditRepo.nativeUpdate.mockResolvedValueOnce(0);

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0, claimHeld: true });
      expect(mockRedditScraper.fetchTopPosts).not.toHaveBeenCalled();
    });

    it('should set a 2h cooldown when a scrape yields 0 new posts', async () => {
      const subName = 'askreddit';
      const subreddit = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: null,
      });
      mockSubredditRepo.findOne.mockResolvedValue(subreddit);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        isInvalid: false,
      });

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0 });
      expect(subreddit.scrapeCooldownUntil).toBeInstanceOf(Date);
      expect(subreddit.scrapeCooldownUntil!.getTime()).toBeGreaterThan(
        Date.now() + 2 * 60 * 60 * 1000 - 1000,
      );
    });

    it('does not steal a live claim even when force is true', async () => {
      const subName = 'askreddit';
      const subreddit = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: null,
        scrapeStartedAt: new Date(Date.now() - 10000),
        scrapeCooldownUntil: new Date(Date.now() + 60 * 60 * 1000),
      });
      mockSubredditRepo.findOne.mockResolvedValue(subreddit);
      mockSubredditRepo.nativeUpdate.mockResolvedValueOnce(0);

      const result = await service.scrapeSubreddit(subName, true);

      expect(mockRedditScraper.fetchTopPosts).not.toHaveBeenCalled();
      expect(result).toEqual({ scrapedPostsCount: 0, claimHeld: true });
    });

    it('bypasses the cooldown when force is true', async () => {
      const subName = 'askreddit';
      const subreddit = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: null,
        scrapeStartedAt: new Date(Date.now() - 10000),
        scrapeCooldownUntil: new Date(Date.now() + 60 * 60 * 1000),
      });
      mockSubredditRepo.findOne.mockResolvedValue(subreddit);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [],
        isInvalid: false,
      });

      const result = await service.scrapeSubreddit(subName, true);

      expect(mockRedditScraper.exists).not.toHaveBeenCalled();
      expect(mockRedditScraper.fetchTopPosts).toHaveBeenCalled();
      expect(result).toEqual({ scrapedPostsCount: 0 });
    });

    it('should save new posts BEFORE purging old ones (per-sub scope)', async () => {
      const subName = 'askreddit';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: null,
      });
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const rawPosts = [
        {
          id: 'p1',
          title: 'T',
          selftext: '',
          author: 'op',
          score: 10,
          created_utc: 1719999999,
        },
      ];
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: rawPosts,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p1',
          created_utc: 1719999999,
        },
      ]);
      mockPostRepo.findOne.mockResolvedValue(null);

      const cleanupSpy = jest.spyOn(service, 'cleanupOldData');

      const result = await service.scrapeSubreddit(subName);

      expect(result.scrapedPostsCount).toBe(1);
      expect(mockEntityManager.persist).toHaveBeenCalled();
      expect(cleanupSpy).toHaveBeenCalledWith('sub-1');
    });

    it('stops quietly when the page fetch fails on the first call', async () => {
      const subName = 'downSub';
      const subEntity = Object.assign(new Subreddit(), {
        id: 'down-uuid',
        name: subName,
        lastScrapedAt: null,
      });

      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockRedditScraper.fetchTopPosts.mockRejectedValue(
        new Error('Browser connection lost'),
      );

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0, failed: true });
      expect(mockSubredditRepo.nativeDelete).not.toHaveBeenCalled();
    });

    it('persists fetcher material fields, comment authors and post media in order', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      const rawPost = {
        id: 'p1',
        title: 'Gallery post',
        selftext: '',
        author: 'op-author',
        score: 42,
        created_utc: 1719999999,
        url: 'https://www.reddit.com/r/Art/comments/p1/gallery_post/',
        kind: 'gallery',
        link_url: null,
        image_urls: ['https://i.redd.it/a.jpeg', 'https://i.redd.it/b.jpeg'],
      };
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [rawPost],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c1',
          body: 'hello '.repeat(3100).trim(),
          author: 'commenter',
          score: 5,
          parent_id: 't3_p1',
          created_utc: 1720000000,
        },
      ]);
      mockRedditMaterialService.prepareForPost.mockResolvedValue({
        linkUrl: null,
        linkSnapshot: null,
        media: [
          {
            position: 0,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/a.jpeg',
            storedPath: 'reddit/images/a.jpeg',
            sha256: 'a'.repeat(64),
            width: 1080,
            height: 720,
            fetchStatus: 'stored',
            perceptualHash: 'dhash64-v1:00000000000003ff',
            ocrText: 'city council approves new light rail line',
            ocrConfidence: 0.94,
            localFeatures: LOCAL_FEATURES,
          },
          {
            position: 1,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/b.jpeg',
            storedPath: null,
            sha256: null,
            width: null,
            height: null,
            fetchStatus: 'failed',
          },
        ],
      });
      mockEntityManager.flush.mockImplementation(() => {
        for (const call of mockEntityManager.persist.mock.calls as Array<
          [unknown]
        >) {
          const entity = call[0];
          if (entity instanceof Post && !entity.id) {
            (entity as unknown as { _id: string })._id = 'post-uuid';
          }
        }
        return Promise.resolve();
      });

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 1 });
      expect(mockRedditMaterialService.prepareForPost).toHaveBeenCalledWith(
        rawPost,
      );
      const persisted = (
        mockEntityManager.persist.mock.calls as Array<[unknown]>
      ).map((call) => call[0]);
      const post = persisted.find(
        (entity): entity is Post => entity instanceof Post,
      );
      expect(post).toBeDefined();
      expect(post).toMatchObject({
        author: 'op-author',
        url: 'https://www.reddit.com/r/Art/comments/p1/gallery_post/',
        kind: 'gallery',
        linkUrl: null,
        linkSnapshot: null,
      });
      const media = flattenPersisted(persisted).filter(
        (entity): entity is PostMedia => entity instanceof PostMedia,
      );
      expect(
        media.map((item) => ({
          postId: item.postId,
          position: item.position,
          mediaKind: item.mediaKind,
          sourceUrl: item.sourceUrl,
          storedPath: item.storedPath,
          fetchStatus: item.fetchStatus,
          perceptualHash: item.perceptualHash,
          ocrText: item.ocrText,
          ocrConfidence: item.ocrConfidence,
          localFeatures: item.localFeatures,
        })),
      ).toEqual([
        {
          postId: 'post-uuid',
          position: 0,
          mediaKind: 'image',
          sourceUrl: 'https://i.redd.it/a.jpeg',
          storedPath: 'reddit/images/a.jpeg',
          fetchStatus: 'stored',
          perceptualHash: 'dhash64-v1:00000000000003ff',
          ocrText: 'city council approves new light rail line',
          ocrConfidence: 0.94,
          localFeatures: LOCAL_FEATURES,
        },
        {
          postId: 'post-uuid',
          position: 1,
          mediaKind: 'image',
          sourceUrl: 'https://i.redd.it/b.jpeg',
          storedPath: null,
          fetchStatus: 'failed',
          perceptualHash: null,
          ocrText: null,
          ocrConfidence: null,
          localFeatures: null,
        },
      ]);
      const upsertedComments = mockEntityManager.upsertMany.mock.calls[0][1];
      expect(upsertedComments[0].author).toBe('commenter');
      expect(upsertedComments[0].parentRedditId).toBeNull();
    });

    it('stores link snapshots and link-preview media on link posts', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      const snapshot = {
        status: 'ok' as const,
        canonicalUrl: 'https://example.com/story',
        finalUrl: 'https://example.com/story',
        title: 'Story',
        siteName: 'Example',
        author: 'Ada',
        publishedAt: '2026-12-16T10:00:00.000Z',
        text: 'Snapshot text',
        truncated: false,
        images: [
          {
            position: 0,
            storedPath: 'reddit/images/hash.jpg',
            sha256: 'b'.repeat(64),
            width: 800,
            height: 600,
            caption: 'Caption',
            fetchStatus: 'stored' as const,
          },
        ],
        failureCode: null,
        contentHash: 'hash',
      };
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p2',
            title: 'Link post',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
            url: 'https://www.reddit.com/r/x/comments/p2/link_post/',
            kind: 'link',
            link_url: 'https://example.com/story',
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c2',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p2',
          created_utc: 1719999999,
        },
      ]);
      mockRedditMaterialService.prepareForPost.mockResolvedValue({
        linkUrl: 'https://example.com/story',
        linkSnapshot: snapshot,
        media: [
          {
            position: 0,
            mediaKind: 'link_preview',
            sourceUrl: 'https://example.com/image.jpg',
            storedPath: 'reddit/images/hash.jpg',
            sha256: 'b'.repeat(64),
            width: 800,
            height: 600,
            fetchStatus: 'stored',
          },
        ],
      });
      mockEntityManager.flush.mockImplementation(() => {
        for (const call of mockEntityManager.persist.mock.calls as Array<
          [unknown]
        >) {
          const entity = call[0];
          if (entity instanceof Post && !entity.id) {
            (entity as unknown as { _id: string })._id = 'post-uuid';
          }
        }
        return Promise.resolve();
      });

      await service.scrapeSubreddit('AskReddit');

      const persisted = (
        mockEntityManager.persist.mock.calls as Array<[unknown]>
      ).map((call) => call[0]);
      const post = persisted.find(
        (entity): entity is Post => entity instanceof Post,
      );
      expect(post?.linkUrl).toBe('https://example.com/story');
      expect(post?.linkSnapshot).toEqual(snapshot);
      const media = flattenPersisted(persisted).filter(
        (entity): entity is PostMedia => entity instanceof PostMedia,
      );
      expect(media).toHaveLength(1);
      expect(media[0]).toMatchObject({
        postId: 'post-uuid',
        mediaKind: 'link_preview',
        storedPath: 'reddit/images/hash.jpg',
      });
    });

    it('still stores the post with a failure status when material preparation throws', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'AskReddit',
        lastScrapedAt: null,
      });
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: [
          {
            id: 'p3',
            title: 'Link post',
            selftext: '',
            author: 'op',
            score: 10,
            created_utc: 1719999999,
            kind: 'link',
            link_url: 'https://example.com/story?utm_source=x',
          },
        ],
        after: null,
        isInvalid: false,
      });
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c3',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p3',
          created_utc: 1719999999,
        },
      ]);
      mockRedditMaterialService.prepareForPost.mockRejectedValue(
        new Error('material backend down'),
      );

      const result = await service.scrapeSubreddit('AskReddit');

      expect(result).toEqual({ scrapedPostsCount: 1 });
      const persisted = (
        mockEntityManager.persist.mock.calls as Array<[unknown]>
      ).map((call) => call[0]);
      const post = persisted.find(
        (entity): entity is Post => entity instanceof Post,
      );
      expect(post?.linkUrl).toBe('https://example.com/story');
      expect(post?.linkSnapshot).toMatchObject({
        status: 'failed',
        canonicalUrl: 'https://example.com/story',
        failureCode: 'extraction_failed',
      });
    });
  });

  describe('cleanupOldData', () => {
    it('should delete posts older than the 7-day window (SCRAPE_WINDOW_MS)', async () => {
      mockPostRepo.nativeDelete.mockResolvedValue(5);

      await service.cleanupOldData();

      expect(mockPostRepo.nativeDelete).toHaveBeenCalled();
      const deleteCalls = mockPostRepo.nativeDelete.mock.calls as Array<
        [FilterQuery<Post>]
      >;
      const deleteArg = deleteCalls[0][0] as { scrapedAt: { $lt: Date } };
      expect(deleteArg.scrapedAt.$lt).toBeInstanceOf(Date);
      const passedDate = deleteArg.scrapedAt.$lt;
      const expectedCutoff = Date.now() - SCRAPE_WINDOW_MS;

      expect(passedDate.getTime()).toBeCloseTo(expectedCutoff, -3);
    });
  });

  describe('validateSubreddit', () => {
    it('should return true if RedditScraperService.exists returns true', async () => {
      mockRedditScraper.fetchTopPosts.mockResolvedValue([]);
      mockRedditScraper.exists.mockResolvedValue(true);

      const result = await service.validateSubreddit('AskReddit');

      expect(result).toBe(true);
      expect(mockRedditScraper.exists).toHaveBeenCalledWith('AskReddit');
    });

    it('should return false if RedditScraperService.exists returns false', async () => {
      mockRedditScraper.exists.mockResolvedValue(false);

      const result = await service.validateSubreddit('private');

      expect(result).toBe(false);
      expect(mockRedditScraper.exists).toHaveBeenCalledWith('private');
    });
  });

  describe('scraping logs', () => {
    const subName = 'askreddit';
    const subEntity = Object.assign(new Subreddit(), {
      id: 'sub-uuid',
      name: subName,
      lastScrapedAt: null,
    });

    function mockFullPostSave() {
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);
      jest.spyOn(service, 'cleanupOldData').mockResolvedValue(undefined);
      mockPostRepo.findOne.mockResolvedValue(null);
      mockRedditScraper.fetchPostComments.mockResolvedValue([
        {
          id: 'c',
          body: 'hello '.repeat(3100).trim(),
          author: 'user',
          score: 10,
          parent_id: 't3_p',
          created_utc: 1719999999,
        },
      ]);
    }

    function pageOf(
      count: number,
      prefix: string,
    ): Array<{
      id: string;
      title: string;
      selftext: string;
      author: string;
      score: number;
      created_utc: number;
    }> {
      return Array.from({ length: count }, (_, i) => ({
        id: `${prefix}${i + 1}`,
        title: `T ${i + 1}`,
        selftext: '',
        author: 'op',
        score: 10,
        created_utc: 1719999999,
      }));
    }

    it('logs ONE summary line with stopReason when the walk finishes', async () => {
      mockFullPostSave();
      const infoSpy = jest
        .spyOn(PinoLogger.prototype, 'info')
        .mockImplementation(() => {});
      mockRedditScraper.fetchTopPosts.mockResolvedValue({
        posts: pageOf(25, 'p'),
        after: null,
        isInvalid: false,
      });

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 20 });
      expect(infoSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: subName,
          saved: 20,
          pages: 1,
          stopReason: 'saved-20',
          scrapeId: expect.any(String) as string,
        }),
        'scrape walk finished',
      );
    });

    it('warns with the reason when a scrape is blocked (cooldown)', async () => {
      const cooling = Object.assign(new Subreddit(), {
        id: 'sub-1',
        name: subName,
        lastScrapedAt: new Date(),
        scrapeStartedAt: null,
        scrapeCooldownUntil: new Date(Date.now() + 60_000),
      });
      mockSubredditRepo.findOne.mockResolvedValue(cooling);
      const warnSpy = jest
        .spyOn(PinoLogger.prototype, 'warn')
        .mockImplementation(() => {});

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 0 });
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ sub: subName, reason: 'cooldown' }),
        expect.stringContaining('skipped'),
      );
    });

    it('logs an error with stopReason when a page fetch fails mid-walk', async () => {
      mockFullPostSave();
      const errorSpy = jest
        .spyOn(PinoLogger.prototype, 'error')
        .mockImplementation(() => {});
      mockRedditScraper.fetchTopPosts
        .mockResolvedValueOnce({
          posts: pageOf(5, 'p'),
          after: 't3_x',
          isInvalid: false,
        })
        .mockRejectedValueOnce(new Error('502 from fetcher'));

      const result = await service.scrapeSubreddit(subName);

      expect(result).toEqual({ scrapedPostsCount: 5, failed: true });
      expect(errorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: subName,
          stopReason: 'fetch-fail',
          err: expect.any(Error) as Error,
        }),
        expect.stringContaining('page fetch'),
      );
    });
  });

  describe('deleteSubreddit', () => {
    it('deletes an existing source by its normalized name', async () => {
      mockSubredditRepo.findOne.mockResolvedValue({ id: 'sub-1' });
      mockSubredditRepo.nativeDelete.mockResolvedValue(1);

      await expect(service.deleteSubreddit('  AskReddit  ')).resolves.toBe(
        true,
      );

      expect(mockSubredditRepo.findOne).toHaveBeenCalledWith({
        name: 'askreddit',
      });
      expect(mockSubredditRepo.nativeDelete).toHaveBeenCalledWith({
        id: 'sub-1',
      });
    });

    it('returns false for a source that does not exist', async () => {
      mockSubredditRepo.findOne.mockResolvedValue(null);

      await expect(service.deleteSubreddit('missing')).resolves.toBe(false);
      expect(mockSubredditRepo.nativeDelete).not.toHaveBeenCalled();
    });

    it('reports an attached source as a conflict', async () => {
      mockSubredditRepo.findOne.mockResolvedValue({ id: 'sub-1' });
      mockSubredditRepo.nativeDelete.mockRejectedValue(
        Object.assign(new Error('fk violation'), { code: '23503' }),
      );

      await expect(service.deleteSubreddit('askreddit')).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('setSubredditCommentSort', () => {
    it('saves the comment order on an existing source and flushes it', async () => {
      const subEntity = Object.assign(new Subreddit(), {
        id: 'sub-uuid',
        name: 'askreddit',
        lastScrapedAt: null,
        commentSort: 'top',
      });
      mockSubredditRepo.findOne.mockResolvedValue(subEntity);

      const updated = await service.setSubredditCommentSort(
        '  AskReddit  ',
        'controversial',
      );

      expect(updated).toBe(subEntity);
      expect(subEntity.commentSort).toBe('controversial');
      expect(mockSubredditRepo.findOne).toHaveBeenCalledWith({
        name: 'askreddit',
      });
      expect(mockEntityManager.flush).toHaveBeenCalled();
    });

    it('returns null without flushing for a source that does not exist', async () => {
      mockSubredditRepo.findOne.mockResolvedValue(null);

      await expect(
        service.setSubredditCommentSort('missing', 'controversial'),
      ).resolves.toBeNull();

      expect(mockEntityManager.flush).not.toHaveBeenCalled();
    });
  });
});
