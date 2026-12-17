import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { RssFeedService } from './rss-feed.service';
import { RssFeed } from './entities/rss-feed.entity';
import { RssFeedSchema } from '../infrastructure/database/schemas/content.schema';

describe('RssFeedService', () => {
  let service: RssFeedService;

  const mockFeedRepo = {
    findOne: jest.fn(),
  };
  const mockEntityManager = {
    persist: jest.fn(),
    remove: jest.fn(),
    flush: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RssFeedService,
        {
          provide: getRepositoryToken(RssFeedSchema),
          useValue: mockFeedRepo,
        },
        { provide: EntityManager, useValue: mockEntityManager },
      ],
    }).compile();

    service = module.get<RssFeedService>(RssFeedService);
    jest.clearAllMocks();
    mockEntityManager.flush.mockResolvedValue(undefined);
  });

  describe('create', () => {
    it('canonicalizes, safety-checks and saves a new feed', async () => {
      mockFeedRepo.findOne.mockResolvedValue(null);

      const feed = await service.create({
        name: '  Example News  ',
        url: ' https://8.8.8.8/feed/?utm_source=admin#top ',
      });

      expect(feed).toBeInstanceOf(RssFeed);
      expect(feed.name).toBe('Example News');
      expect(feed.url).toBe('https://8.8.8.8/feed');
      expect(mockFeedRepo.findOne).toHaveBeenCalledWith({
        url: 'https://8.8.8.8/feed',
      });
      expect(mockEntityManager.persist).toHaveBeenCalledWith(feed);
      expect(mockEntityManager.flush).toHaveBeenCalledTimes(1);
    });

    it('rejects an unsafe URL before looking up or saving it', async () => {
      await expect(
        service.create({
          name: 'Local',
          url: 'http://127.0.0.1/feed.xml',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.create({ name: 'File', url: 'ftp://8.8.8.8/feed.xml' }),
      ).rejects.toThrow(BadRequestException);
      expect(mockFeedRepo.findOne).not.toHaveBeenCalled();
      expect(mockEntityManager.persist).not.toHaveBeenCalled();
    });

    it('rejects a feed whose canonical URL already exists', async () => {
      mockFeedRepo.findOne.mockResolvedValue(
        new RssFeed('Existing', 'https://8.8.8.8/feed', 'feed-1'),
      );

      await expect(
        service.create({ name: 'Duplicate', url: 'https://8.8.8.8/feed' }),
      ).rejects.toThrow(ConflictException);
      expect(mockEntityManager.persist).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('updates the name without touching fetch state', async () => {
      const feed = new RssFeed('Old', 'https://8.8.8.8/feed', 'feed-1');
      feed.etag = '"v1"';
      feed.lastModified = 'Wed, 16 Dec 2026 10:00:00 GMT';
      feed.lastFetchedAt = new Date('2026-12-16T11:00:00.000Z');
      mockFeedRepo.findOne.mockResolvedValue(feed);

      const updated = await service.update('feed-1', { name: 'New' });

      expect(updated).toBe(feed);
      expect(feed.name).toBe('New');
      expect(feed.url).toBe('https://8.8.8.8/feed');
      expect(feed.etag).toBe('"v1"');
      expect(feed.lastFetchedAt).toEqual(new Date('2026-12-16T11:00:00.000Z'));
      expect(mockFeedRepo.findOne).toHaveBeenCalledTimes(1);
      expect(mockEntityManager.flush).toHaveBeenCalled();
    });

    it('canonicalizes a changed URL and clears conditional fetch state', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/old', 'feed-1');
      feed.etag = '"v1"';
      feed.lastModified = 'Wed, 16 Dec 2026 10:00:00 GMT';
      feed.lastFetchedAt = new Date('2026-12-16T11:00:00.000Z');
      feed.fetchStartedAt = new Date('2026-12-16T11:05:00.000Z');
      feed.fetchCooldownUntil = new Date('2026-12-16T11:10:00.000Z');
      feed.fetchClaimId = 'run-1';
      mockFeedRepo.findOne
        .mockResolvedValueOnce(feed)
        .mockResolvedValueOnce(null);

      await service.update('feed-1', {
        url: ' https://8.8.8.8/new/?utm_medium=rss#fragment ',
      });

      expect(feed.url).toBe('https://8.8.8.8/new');
      expect(mockFeedRepo.findOne).toHaveBeenLastCalledWith({
        url: 'https://8.8.8.8/new',
      });
      expect(feed.etag).toBeNull();
      expect(feed.lastModified).toBeNull();
      expect(feed.lastFetchedAt).toBeNull();
      expect(feed.fetchStartedAt).toBeNull();
      expect(feed.fetchCooldownUntil).toBeNull();
      expect(feed.fetchClaimId).toBeNull();
      expect(mockEntityManager.flush).toHaveBeenCalled();
    });

    it('does not reset fetch state when the canonical URL is unchanged', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/feed', 'feed-1');
      feed.etag = '"v1"';
      mockFeedRepo.findOne.mockResolvedValueOnce(feed);

      await service.update('feed-1', {
        url: 'https://8.8.8.8/feed/?utm_source=other',
      });

      expect(feed.etag).toBe('"v1"');
      expect(mockFeedRepo.findOne).toHaveBeenCalledTimes(1);
    });

    it('rejects a changed URL that belongs to another feed', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/old', 'feed-1');
      mockFeedRepo.findOne
        .mockResolvedValueOnce(feed)
        .mockResolvedValueOnce(
          new RssFeed('Other', 'https://8.8.8.8/taken', 'feed-2'),
        );

      await expect(
        service.update('feed-1', { url: 'https://8.8.8.8/taken' }),
      ).rejects.toThrow(ConflictException);
      expect(feed.url).toBe('https://8.8.8.8/old');
      expect(mockEntityManager.flush).not.toHaveBeenCalled();
    });

    it('is a 404 for an unknown feed', async () => {
      mockFeedRepo.findOne.mockResolvedValue(null);

      await expect(
        service.update('missing', { name: 'Renamed' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('deletes an existing feed', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/feed', 'feed-1');
      mockFeedRepo.findOne.mockResolvedValue(feed);

      await service.remove('feed-1');

      expect(mockEntityManager.remove).toHaveBeenCalledWith(feed);
      expect(mockEntityManager.flush).toHaveBeenCalled();
    });

    it('reports a feed still attached to a line-up slot as a conflict', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/feed', 'feed-1');
      mockFeedRepo.findOne.mockResolvedValue(feed);
      mockEntityManager.flush.mockRejectedValue(
        Object.assign(new Error('fk violation'), { code: '23503' }),
      );

      await expect(service.remove('feed-1')).rejects.toThrow(ConflictException);
    });

    it('is a 404 for an unknown feed', async () => {
      mockFeedRepo.findOne.mockResolvedValue(null);

      await expect(service.remove('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('findById', () => {
    it('returns the feed or null', async () => {
      const feed = new RssFeed('News', 'https://8.8.8.8/feed', 'feed-1');
      mockFeedRepo.findOne.mockResolvedValueOnce(feed);

      await expect(service.findById('feed-1')).resolves.toBe(feed);
      expect(mockFeedRepo.findOne).toHaveBeenCalledWith({ id: 'feed-1' });

      mockFeedRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findById('missing')).resolves.toBeNull();
    });
  });
});
