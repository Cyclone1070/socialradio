import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import { StoryMatch } from './entities/story-match.entity';
import { StoryMatchSchema } from '../infrastructure/database/schemas/story.schema';
import {
  StoryMatchService,
  type RecordStoryMatchInput,
} from './story-match.service';

const NOW = new Date('2026-12-17T12:00:00.000Z');

function evidence(
  overrides: Partial<RecordStoryMatchInput> = {},
): RecordStoryMatchInput {
  return {
    leftKind: 'reddit_post',
    leftItemId: 'item-b',
    rightKind: 'reddit_post',
    rightItemId: 'item-a',
    method: 'minhash',
    methodVersion: 'v1',
    score: 0.91,
    sameStory: true,
    ...overrides,
  };
}

describe('StoryMatchService', () => {
  let service: StoryMatchService;
  let matchRepo: { findOne: jest.Mock; find: jest.Mock };
  let em: { persist: jest.Mock; flush: jest.Mock; getRepository: jest.Mock };
  let txRepo: { findOne: jest.Mock; find: jest.Mock };
  let txPersist: jest.Mock;
  let txFlush: jest.Mock;

  beforeEach(async () => {
    matchRepo = { findOne: jest.fn(), find: jest.fn() };
    txRepo = { findOne: jest.fn(), find: jest.fn() };
    txPersist = jest.fn();
    txFlush = jest.fn().mockResolvedValue(undefined);
    em = {
      persist: jest.fn(),
      flush: jest.fn().mockResolvedValue(undefined),
      getRepository: jest.fn(() => txRepo),
    };
    matchRepo.findOne.mockResolvedValue(null);
    matchRepo.find.mockResolvedValue([]);
    txRepo.findOne.mockResolvedValue(null);
    txRepo.find.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoryMatchService,
        { provide: getRepositoryToken(StoryMatchSchema), useValue: matchRepo },
        { provide: EntityManager, useValue: em },
      ],
    }).compile();
    service = module.get(StoryMatchService);
  });

  describe('recordEvidence', () => {
    it('records canonical pair identity, method evidence and timestamp', async () => {
      let persisted: StoryMatch | undefined;
      em.persist.mockImplementation((entity: StoryMatch) => {
        persisted = entity;
      });

      const result = await service.recordEvidence(evidence(), { now: NOW });

      expect(matchRepo.findOne).toHaveBeenCalledWith({
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        method: 'minhash',
        methodVersion: 'v1',
      });
      expect(persisted).toBeInstanceOf(StoryMatch);
      expect(persisted).toBe(result);
      expect(result.pairKey).toBe('reddit_post:item-a|reddit_post:item-b');
      expect(result.leftKind).toBe('reddit_post');
      expect(result.leftItemId).toBe('item-a');
      expect(result.rightKind).toBe('reddit_post');
      expect(result.rightItemId).toBe('item-b');
      expect(result.method).toBe('minhash');
      expect(result.methodVersion).toBe('v1');
      expect(result.score).toBe(0.91);
      expect(result.sameStory).toBe(true);
      expect(result.createdAt).toEqual(NOW);
      expect(em.flush).toHaveBeenCalledTimes(1);
    });

    it('updates an existing unique pair/method/version instead of duplicating it', async () => {
      const existing = new StoryMatch(
        'reddit_post:item-a|reddit_post:item-b',
        'reddit_post',
        'item-a',
        'reddit_post',
        'item-b',
        'minhash',
        0.1,
        false,
        'v1',
        new Date('2026-12-16T00:00:00.000Z'),
        'match-existing',
      );
      matchRepo.findOne.mockResolvedValue(existing);

      const result = await service.recordEvidence(
        evidence({ score: 0.75, sameStory: false }),
        { now: NOW },
      );

      expect(result).toBe(existing);
      expect(result.id).toBe('match-existing');
      expect(result.score).toBe(0.75);
      expect(result.sameStory).toBe(false);
      expect(em.persist).not.toHaveBeenCalled();
      expect(em.flush).toHaveBeenCalledTimes(1);
    });

    it('keeps separate rows for different methods and method versions', async () => {
      await service.recordEvidence(evidence({ method: 'exact', score: 1 }), {
        now: NOW,
      });
      await service.recordEvidence(
        evidence({ method: 'minhash', score: 0.8 }),
        {
          now: NOW,
        },
      );
      await service.recordEvidence(
        evidence({ method: 'minhash', methodVersion: 'v2', score: 0.7 }),
        { now: NOW },
      );

      expect(matchRepo.findOne).toHaveBeenNthCalledWith(1, {
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        method: 'exact',
        methodVersion: 'v1',
      });
      expect(matchRepo.findOne).toHaveBeenNthCalledWith(2, {
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        method: 'minhash',
        methodVersion: 'v1',
      });
      expect(matchRepo.findOne).toHaveBeenNthCalledWith(3, {
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        method: 'minhash',
        methodVersion: 'v2',
      });
      expect(em.persist).toHaveBeenCalledTimes(3);
    });

    it('recovers from a unique race by updating the row another writer inserted', async () => {
      const raced = new StoryMatch(
        'reddit_post:item-a|reddit_post:item-b',
        'reddit_post',
        'item-a',
        'reddit_post',
        'item-b',
        'minhash',
        0.2,
        false,
        'v1',
        NOW,
        'match-raced',
      );
      matchRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(raced);
      em.flush
        .mockRejectedValueOnce({ code: '23505' })
        .mockResolvedValueOnce(undefined);

      const result = await service.recordEvidence(evidence(), { now: NOW });

      expect(result).toBe(raced);
      expect(result.score).toBe(0.91);
      expect(result.sameStory).toBe(true);
      expect(em.persist).toHaveBeenCalledTimes(1);
      expect(em.flush).toHaveBeenCalledTimes(2);
    });

    it('rethrows non-unique flush failures', async () => {
      em.flush.mockRejectedValue(new Error('connection lost'));
      await expect(
        service.recordEvidence(evidence(), { now: NOW }),
      ).rejects.toThrow('connection lost');
      expect(matchRepo.findOne).toHaveBeenCalledTimes(1);
    });

    it('uses a supplied transaction manager and repository for reads and writes', async () => {
      const tx = {
        getRepository: jest.fn((schema: unknown) => {
          if (schema === StoryMatchSchema) return txRepo;
          throw new Error('unexpected repository');
        }),
        persist: txPersist,
        flush: txFlush,
      };
      let persisted: StoryMatch | undefined;
      txPersist.mockImplementation((entity: StoryMatch) => {
        persisted = entity;
      });

      const result = await service.recordEvidence(evidence(), {
        em: tx as never,
        now: NOW,
      });

      expect(txRepo.findOne).toHaveBeenCalledWith({
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        method: 'minhash',
        methodVersion: 'v1',
      });
      expect(txPersist).toHaveBeenCalledWith(persisted);
      expect(txFlush).toHaveBeenCalledTimes(1);
      expect(matchRepo.findOne).not.toHaveBeenCalled();
      expect(em.persist).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(result.pairKey).toBe('reddit_post:item-a|reddit_post:item-b');
    });
  });

  describe('listForPair', () => {
    it('looks up canonical pair evidence, optionally by method version', async () => {
      const row = new StoryMatch(
        'reddit_post:item-a|reddit_post:item-b',
        'reddit_post',
        'item-a',
        'reddit_post',
        'item-b',
        'exact',
        1,
        true,
        'v1',
        NOW,
        'match-1',
      );
      matchRepo.find.mockResolvedValue([row]);
      const left = { kind: 'reddit_post' as const, itemId: 'item-b' };
      const right = { kind: 'reddit_post' as const, itemId: 'item-a' };

      await expect(
        service.listForPair(left, right, { methodVersion: 'v1' }),
      ).resolves.toEqual([row]);
      expect(matchRepo.find).toHaveBeenNthCalledWith(1, {
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
        methodVersion: 'v1',
      });

      await expect(service.listForPair(left, right)).resolves.toEqual([row]);
      expect(matchRepo.find).toHaveBeenNthCalledWith(2, {
        pairKey: 'reddit_post:item-a|reddit_post:item-b',
      });
    });

    it('uses the supplied transaction repository for cache lookups', async () => {
      const row = new StoryMatch(
        'rss_article:a|rss_article:b',
        'rss_article',
        'a',
        'rss_article',
        'b',
        'simhash',
        0.9,
        true,
        'v1',
        NOW,
        'match-2',
      );
      txRepo.find.mockResolvedValue([row]);
      const tx = {
        getRepository: jest.fn(() => txRepo),
      };
      const result = await service.listForPair(
        { kind: 'rss_article', itemId: 'b' },
        { kind: 'rss_article', itemId: 'a' },
        { methodVersion: 'v1', em: tx as never },
      );
      expect(result).toEqual([row]);
      expect(txRepo.find).toHaveBeenCalledWith({
        pairKey: 'rss_article:a|rss_article:b',
        methodVersion: 'v1',
      });
      expect(matchRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('listForVersion', () => {
    it('lists every pair outcome for one grouping version, not other versions', async () => {
      const row = new StoryMatch(
        'reddit_post:item-a|reddit_post:item-b',
        'reddit_post',
        'item-a',
        'reddit_post',
        'item-b',
        'simhash',
        null,
        false,
        'v1',
        NOW,
        'match-version',
      );
      matchRepo.find.mockResolvedValue([row]);
      await expect(service.listForVersion('v1')).resolves.toEqual([row]);
      expect(matchRepo.find).toHaveBeenCalledWith({ methodVersion: 'v1' });
    });

    it('uses the supplied transaction repository for the version scan', async () => {
      const row = new StoryMatch(
        'rss_article:a|rss_article:b',
        'rss_article',
        'a',
        'rss_article',
        'b',
        'exact',
        1,
        true,
        'v2',
        NOW,
        'match-tx-version',
      );
      txRepo.find.mockResolvedValue([row]);
      const tx = { getRepository: jest.fn(() => txRepo) };
      await expect(
        service.listForVersion('v2', { em: tx as never }),
      ).resolves.toEqual([row]);
      expect(txRepo.find).toHaveBeenCalledWith({ methodVersion: 'v2' });
      expect(matchRepo.find).not.toHaveBeenCalled();
    });
  });
});
