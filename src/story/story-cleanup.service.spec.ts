import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { EntityManager } from '@mikro-orm/postgresql';
import { LockMode } from '@mikro-orm/core';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import { Article } from '../content/entities/article.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { ArticleSchema } from '../infrastructure/database/schemas/content.schema';
import {
  StoryCleanupService,
  type StoryCleanupResult,
} from './story-cleanup.service';
import { STORY_RETENTION_DAYS } from './story.constants';
import type { ParkedReason, StoryKind, StoryStatus } from './types/story.types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date('2026-12-17T12:00:00.000Z');
const RETENTION_CUTOFF = new Date(
  NOW.getTime() - STORY_RETENTION_DAYS * DAY_MS,
);

type Where = Record<string, unknown>;
type FindOptions = {
  orderBy?: Record<string, 'asc' | 'desc'>;
  limit?: number;
  fields?: string[];
  lockMode?: LockMode;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    !Array.isArray(value)
  );
}

function equalQueryValue(left: unknown, right: unknown): boolean {
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() === right.getTime();
  }
  return left === right;
}

function comparable(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (condition === null) return value === null || value === undefined;
  if (condition instanceof Date) {
    return value instanceof Date && value.getTime() === condition.getTime();
  }
  if (isRecord(condition)) {
    if ('$in' in condition) {
      const list = condition.$in;
      return (
        Array.isArray(list) &&
        list.some((candidate) => equalQueryValue(value, candidate))
      );
    }
    if ('$gt' in condition) {
      const left = comparable(value);
      const right = comparable(condition.$gt);
      return left !== null && right !== null && left > right;
    }
    if ('$lte' in condition) {
      const left = comparable(value);
      const right = comparable(condition.$lte);
      return left !== null && right !== null && left <= right;
    }
    if ('$lt' in condition) {
      const left = comparable(value);
      const right = comparable(condition.$lt);
      return left !== null && right !== null && left < right;
    }
  }
  return equalQueryValue(value, condition);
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

function compareOrder(left: unknown, right: unknown): number {
  if (left === right) return 0;
  if (left === null || left === undefined) return -1;
  if (right === null || right === undefined) return 1;
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime();
  }
  if (typeof left === 'number' && typeof right === 'number') {
    return left - right;
  }
  if (typeof left === 'string' && typeof right === 'string') {
    return left.localeCompare(right);
  }
  return 0;
}

class FakeRepo<T extends object> {
  find: jest.Mock<Promise<T[]>, [Where?, FindOptions?]>;
  nativeUpdate: jest.Mock<Promise<number>, [Where, Record<string, unknown>]>;
  nativeDelete: jest.Mock<Promise<number>, [Where]>;

  constructor(public rows: T[]) {
    this.find = jest.fn((where, options) =>
      Promise.resolve(this.findRows(where, options)),
    );
    this.nativeUpdate = jest.fn((where, data) =>
      Promise.resolve(this.updateRows(where, data)),
    );
    this.nativeDelete = jest.fn((where) =>
      Promise.resolve(this.deleteRows(where)),
    );
  }

  private findRows(where?: Where, options?: FindOptions): T[] {
    let matches = this.rows.filter((row) => matchesWhere(row, where));
    if (options?.orderBy) {
      const entries = Object.entries(options.orderBy);
      matches = [...matches].sort((left, right) => {
        for (const [key, direction] of entries) {
          const compared = compareOrder(
            fieldOf(left, key),
            fieldOf(right, key),
          );
          if (compared !== 0) {
            return direction === 'desc' ? -compared : compared;
          }
        }
        return 0;
      });
    }
    if (options?.limit !== undefined) {
      matches = matches.slice(0, options.limit);
    }
    return matches;
  }

  private updateRows(where: Where, data: Record<string, unknown>): number {
    const matches = this.rows.filter((row) => matchesWhere(row, where));
    for (const row of matches) {
      Object.assign(row, data);
    }
    return matches.length;
  }

  private deleteRows(where: Where): number {
    const kept = this.rows.filter((row) => !matchesWhere(row, where));
    const deleted = this.rows.length - kept.length;
    this.rows.splice(0, this.rows.length, ...kept);
    return deleted;
  }
}

interface FakeEm {
  transactional: jest.Mock<
    Promise<unknown>,
    [(tx: unknown) => Promise<unknown>]
  >;
  getRepository: jest.Mock<unknown, [unknown]>;
}

interface StoryOverrides {
  id: string;
  channelId?: string;
  kind?: StoryKind;
  status?: StoryStatus;
  title?: string;
  materialVersion?: number;
  gatedVersion?: number;
  qualityScore?: number | null;
  reporterSuitable?: boolean;
  useByAt?: Date;
  parkedReason?: ParkedReason | null;
  heldBySlotId?: string | null;
  heldByClaimId?: string | null;
  heldAt?: Date | null;
  reporterPiece?: boolean;
  airedSegmentId?: string | null;
  airedAt?: Date | null;
  cooldownUntil?: Date | null;
  scriptRejectionCount?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

function makeStory(overrides: StoryOverrides): Story {
  const status = overrides.status ?? 'approved';
  const materialVersion = overrides.materialVersion ?? 1;
  const story = new Story(
    overrides.channelId ?? 'channel-1',
    overrides.kind ?? 'news_roundup',
    status,
    overrides.title ?? 'A story title',
    overrides.useByAt ?? new Date(NOW.getTime() + HOUR_MS),
    overrides.id,
    overrides.createdAt ?? new Date(NOW.getTime() - HOUR_MS),
    overrides.updatedAt ?? new Date(NOW.getTime() - HOUR_MS),
  );
  story.materialVersion = materialVersion;
  if (overrides.gatedVersion !== undefined) {
    story.gatedVersion = overrides.gatedVersion;
  } else if (status === 'approved' || status === 'held' || status === 'aired') {
    story.gatedVersion = materialVersion;
  }
  story.qualityScore =
    'qualityScore' in overrides ? (overrides.qualityScore ?? null) : 50;
  if (overrides.reporterSuitable !== undefined) {
    story.reporterSuitable = overrides.reporterSuitable;
  }
  if (overrides.parkedReason !== undefined) {
    story.parkedReason = overrides.parkedReason;
  }
  if (overrides.heldBySlotId !== undefined) {
    story.heldBySlotId = overrides.heldBySlotId;
  }
  if (overrides.heldByClaimId !== undefined) {
    story.heldByClaimId = overrides.heldByClaimId;
  }
  if (overrides.heldAt !== undefined) {
    story.heldAt = overrides.heldAt;
  }
  if (overrides.reporterPiece !== undefined) {
    story.reporterPiece = overrides.reporterPiece;
  }
  if (overrides.airedSegmentId !== undefined) {
    story.airedSegmentId = overrides.airedSegmentId;
  }
  if (overrides.airedAt !== undefined) {
    story.airedAt = overrides.airedAt;
  }
  if (overrides.cooldownUntil !== undefined) {
    story.cooldownUntil = overrides.cooldownUntil;
  }
  if (overrides.scriptRejectionCount !== undefined) {
    story.scriptRejectionCount = overrides.scriptRejectionCount;
  }
  return story;
}

function makeItem(storyId: string, itemId: string): StoryItem {
  return new StoryItem(
    'channel-1',
    storyId,
    'rss_article',
    itemId,
    'rss',
    'feed-a',
    'Feed A',
    'An article',
    'https://news.example/article',
    new Date(NOW.getTime() - HOUR_MS),
    {
      summary: 'summary',
      content: 'content',
      publication: 'Daily Example',
      link: 'https://news.example/article',
      linkSnapshot: null,
      media: [],
    },
    0,
    `${storyId}:item:${itemId}`,
    new Date(NOW.getTime() - HOUR_MS),
  );
}

function makeArticle(id: string, publishedAt: Date): Article {
  return new Article(
    `https://news.example/${id}`,
    `Article ${id}`,
    'summary',
    'content',
    'Daily Example',
    'Author',
    publishedAt,
    new Date(publishedAt.getTime() + HOUR_MS),
    id,
  );
}

function emptyResult(): StoryCleanupResult {
  return {
    parkedStale: 0,
    releasedHeldMissingSlot: 0,
    parkedHeldMissingSlotStale: 0,
    purgedStoryItems: 0,
    purgedAiredStories: 0,
    purgedRssArticles: 0,
  };
}

describe('StoryCleanupService', () => {
  let service: StoryCleanupService;
  let storyRepo: FakeRepo<Story>;
  let itemRepo: FakeRepo<StoryItem>;
  let articleRepo: FakeRepo<Article>;
  let em: FakeEm;

  beforeEach(async () => {
    storyRepo = new FakeRepo<Story>([]);
    itemRepo = new FakeRepo<StoryItem>([]);
    articleRepo = new FakeRepo<Article>([]);
    em = {
      transactional: jest.fn<
        Promise<unknown>,
        [(tx: unknown) => Promise<unknown>]
      >(),
      getRepository: jest.fn<unknown, [unknown]>((schema: unknown) => {
        if (schema === StorySchema) return storyRepo;
        if (schema === StoryItemSchema) return itemRepo;
        if (schema === ArticleSchema) return articleRepo;
        throw new Error('unexpected schema');
      }),
    };
    em.transactional.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(em),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoryCleanupService,
        { provide: EntityManager, useValue: em },
      ],
    }).compile();

    service = module.get<StoryCleanupService>(StoryCleanupService);
  });

  it('parks open and approved stories at or past useByAt as stale and leaves fresh and other statuses alone', async () => {
    const staleOpen = makeStory({
      id: 'stale-open',
      status: 'open',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      gatedVersion: 0,
    });
    const staleApproved = makeStory({
      id: 'stale-approved',
      status: 'approved',
      useByAt: new Date(NOW.getTime()),
      materialVersion: 3,
      gatedVersion: 3,
      qualityScore: 88,
      reporterSuitable: true,
      reporterPiece: false,
    });
    const freshOpen = makeStory({
      id: 'fresh-open',
      status: 'open',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      gatedVersion: 0,
    });
    const freshApproved = makeStory({
      id: 'fresh-approved',
      status: 'approved',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
    });
    const alreadyParked = makeStory({
      id: 'already-parked',
      status: 'parked',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      parkedReason: 'gate_failed',
    });
    const airedStale = makeStory({
      id: 'aired-stale',
      status: 'aired',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      airedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const activeHeldStale = makeStory({
      id: 'active-held-stale',
      status: 'held',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      heldBySlotId: 'slot-1',
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    storyRepo.rows.push(
      staleOpen,
      staleApproved,
      freshOpen,
      freshApproved,
      alreadyParked,
      airedStale,
      activeHeldStale,
    );

    const result = await service.sweep(NOW);

    expect(result).toEqual({
      ...emptyResult(),
      parkedStale: 2,
    });
    for (const story of [staleOpen, staleApproved]) {
      expect(story.status).toBe('parked');
      expect(story.parkedReason).toBe('stale');
      expect(story.updatedAt.getTime()).toBe(NOW.getTime());
    }
    expect(staleApproved.materialVersion).toBe(3);
    expect(staleApproved.gatedVersion).toBe(3);
    expect(staleApproved.qualityScore).toBe(88);
    expect(staleApproved.reporterSuitable).toBe(true);
    expect(staleOpen.gatedVersion).toBe(0);
    expect(freshOpen.status).toBe('open');
    expect(freshApproved.status).toBe('approved');
    expect(alreadyParked.status).toBe('parked');
    expect(alreadyParked.parkedReason).toBe('gate_failed');
    expect(airedStale.status).toBe('aired');
    expect(activeHeldStale.status).toBe('held');
    expect(activeHeldStale.heldBySlotId).toBe('slot-1');
    expect(activeHeldStale.heldByClaimId).toBe('claim-1');
    expect(activeHeldStale.heldAt?.getTime()).toBe(NOW.getTime() - 2 * HOUR_MS);
    expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
      {
        status: { $in: ['open', 'approved'] },
        useByAt: { $lte: NOW },
      },
      {
        status: 'parked',
        parkedReason: 'stale',
        updatedAt: NOW,
      },
    );
    expect(em.transactional).toHaveBeenCalledTimes(1);
  });

  it('releases fresh held stories whose slot is gone and parks stale ones, without touching active holds', async () => {
    const freshMissingSlot = makeStory({
      id: 'fresh-missing-slot',
      status: 'held',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      heldBySlotId: null,
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
      materialVersion: 2,
      gatedVersion: 2,
      qualityScore: 77,
    });
    const staleMissingSlot = makeStory({
      id: 'stale-missing-slot',
      status: 'held',
      useByAt: new Date(NOW.getTime()),
      heldBySlotId: null,
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
      gatedVersion: 1,
    });
    const freshActive = makeStory({
      id: 'fresh-active',
      status: 'held',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      heldBySlotId: 'slot-1',
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const staleActive = makeStory({
      id: 'stale-active',
      status: 'held',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      heldBySlotId: 'slot-1',
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
    });
    storyRepo.rows.push(
      freshMissingSlot,
      staleMissingSlot,
      freshActive,
      staleActive,
    );

    const result = await service.sweep(NOW);

    expect(result).toEqual({
      ...emptyResult(),
      releasedHeldMissingSlot: 1,
      parkedHeldMissingSlotStale: 1,
    });
    expect(freshMissingSlot.status).toBe('approved');
    expect(freshMissingSlot.parkedReason).toBeNull();
    expect(freshMissingSlot.heldBySlotId).toBeNull();
    expect(freshMissingSlot.heldByClaimId).toBeNull();
    expect(freshMissingSlot.heldAt).toBeNull();
    expect(freshMissingSlot.materialVersion).toBe(2);
    expect(freshMissingSlot.gatedVersion).toBe(2);
    expect(freshMissingSlot.qualityScore).toBe(77);
    expect(freshMissingSlot.updatedAt.getTime()).toBe(NOW.getTime());

    expect(staleMissingSlot.status).toBe('parked');
    expect(staleMissingSlot.parkedReason).toBe('stale');
    expect(staleMissingSlot.heldBySlotId).toBeNull();
    expect(staleMissingSlot.heldByClaimId).toBeNull();
    expect(staleMissingSlot.heldAt).toBeNull();
    expect(staleMissingSlot.gatedVersion).toBe(1);
    expect(staleMissingSlot.updatedAt.getTime()).toBe(NOW.getTime());

    for (const active of [freshActive, staleActive]) {
      expect(active.status).toBe('held');
      expect(active.heldBySlotId).toBe('slot-1');
      expect(active.heldByClaimId).toBe('claim-1');
      expect(active.heldAt?.getTime()).toBe(NOW.getTime() - HOUR_MS);
    }
    expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
      {
        status: 'held',
        heldBySlotId: null,
        useByAt: { $gt: NOW },
      },
      {
        status: 'approved',
        parkedReason: null,
        heldBySlotId: null,
        heldByClaimId: null,
        heldAt: null,
        updatedAt: NOW,
      },
    );
    expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
      {
        status: 'held',
        heldBySlotId: null,
        useByAt: { $lte: NOW },
      },
      {
        status: 'parked',
        parkedReason: 'stale',
        heldBySlotId: null,
        heldByClaimId: null,
        heldAt: null,
        updatedAt: NOW,
      },
    );
  });

  it('purges aired stories only when aired_at is older than the retention cutoff, along with their item snapshots', async () => {
    const expired = makeStory({
      id: 'expired',
      status: 'aired',
      airedAt: new Date(RETENTION_CUTOFF.getTime() - 1),
      gatedVersion: 1,
    });
    const atBoundary = makeStory({
      id: 'at-boundary',
      status: 'aired',
      airedAt: new Date(RETENTION_CUTOFF.getTime()),
    });
    const recent = makeStory({
      id: 'recent',
      status: 'aired',
      airedAt: new Date(NOW.getTime() - 13 * DAY_MS),
    });
    const expiredNoItems = makeStory({
      id: 'expired-no-items',
      status: 'aired',
      airedAt: new Date(RETENTION_CUTOFF.getTime() - DAY_MS),
    });
    const oldParked = makeStory({
      id: 'old-parked',
      status: 'parked',
      parkedReason: 'writer_rejected',
      useByAt: new Date(NOW.getTime() - 100 * DAY_MS),
      createdAt: new Date(NOW.getTime() - 100 * DAY_MS),
      gatedVersion: 1,
    });
    const oldApproved = makeStory({
      id: 'old-approved',
      status: 'approved',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
    });
    storyRepo.rows.push(
      expired,
      atBoundary,
      recent,
      expiredNoItems,
      oldParked,
      oldApproved,
    );
    itemRepo.rows.push(
      makeItem('expired', 'item-1'),
      makeItem('expired', 'item-2'),
      makeItem('at-boundary', 'item-3'),
      makeItem('recent', 'item-4'),
    );

    const result = await service.sweep(NOW);

    expect(result).toEqual({
      ...emptyResult(),
      parkedStale: 1,
      purgedStoryItems: 2,
      purgedAiredStories: 2,
    });
    expect(storyRepo.rows.map((story) => story.id)).toEqual([
      'at-boundary',
      'recent',
      'old-parked',
      'old-approved',
    ]);
    expect(itemRepo.rows.map((item) => item.storyId)).toEqual([
      'at-boundary',
      'recent',
    ]);
    expect(atBoundary.status).toBe('aired');
    expect(recent.status).toBe('aired');
    expect(oldParked.status).toBe('parked');
    expect(oldParked.parkedReason).toBe('writer_rejected');
    expect(oldApproved.status).toBe('parked');
    expect(oldApproved.parkedReason).toBe('stale');
    expect(
      storyRepo.find.mock.calls.some(
        ([where, options]) =>
          matchesWhere(
            {
              status: 'aired',
              airedAt: new Date(RETENTION_CUTOFF.getTime() - 1),
            },
            where,
          ) && options?.lockMode === LockMode.PESSIMISTIC_WRITE,
      ),
    ).toBe(true);
    expect(storyRepo.nativeDelete).toHaveBeenCalledWith({
      id: { $in: ['expired', 'expired-no-items'] },
      status: 'aired',
      airedAt: { $lt: RETENTION_CUTOFF },
    });
    expect(itemRepo.nativeDelete).toHaveBeenCalledWith({
      storyId: { $in: ['expired', 'expired-no-items'] },
    });
  });

  it('does not delete items or stories when no aired story is expired', async () => {
    storyRepo.rows.push(
      makeStory({
        id: 'recent-aired',
        status: 'aired',
        airedAt: new Date(NOW.getTime() - DAY_MS),
      }),
    );
    itemRepo.rows.push(makeItem('recent-aired', 'item-1'));

    const result = await service.sweep(NOW);

    expect(result).toEqual(emptyResult());
    expect(storyRepo.nativeDelete).not.toHaveBeenCalled();
    expect(itemRepo.nativeDelete).not.toHaveBeenCalled();
    expect(storyRepo.rows).toHaveLength(1);
    expect(itemRepo.rows).toHaveLength(1);
  });

  it('is a no-op on fresh stories across every status', async () => {
    const freshOpen = makeStory({
      id: 'fresh-open',
      status: 'open',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      gatedVersion: 0,
    });
    const freshApproved = makeStory({
      id: 'fresh-approved',
      status: 'approved',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
    });
    const freshHeld = makeStory({
      id: 'fresh-held',
      status: 'held',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      heldBySlotId: 'slot-1',
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const freshAired = makeStory({
      id: 'fresh-aired',
      status: 'aired',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      airedAt: new Date(NOW.getTime() - HOUR_MS),
    });
    storyRepo.rows.push(freshOpen, freshApproved, freshHeld, freshAired);

    const result = await service.sweep(NOW);

    expect(result).toEqual(emptyResult());
    expect(freshOpen.status).toBe('open');
    expect(freshApproved.status).toBe('approved');
    expect(freshHeld.status).toBe('held');
    expect(freshHeld.heldBySlotId).toBe('slot-1');
    expect(freshHeld.heldByClaimId).toBe('claim-1');
    expect(freshHeld.heldAt?.getTime()).toBe(NOW.getTime() - HOUR_MS);
    expect(freshAired.status).toBe('aired');
    expect(storyRepo.nativeDelete).not.toHaveBeenCalled();
    expect(itemRepo.nativeDelete).not.toHaveBeenCalled();
  });

  it('reports counts for all branches in one sweep and uses the transaction EntityManager', async () => {
    const staleOpen = makeStory({
      id: 'stale-open',
      status: 'open',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      gatedVersion: 0,
    });
    const staleHeldMissing = makeStory({
      id: 'stale-held-missing',
      status: 'held',
      useByAt: new Date(NOW.getTime() - HOUR_MS),
      heldBySlotId: null,
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - 2 * HOUR_MS),
    });
    const freshHeldMissing = makeStory({
      id: 'fresh-held-missing',
      status: 'held',
      useByAt: new Date(NOW.getTime() + HOUR_MS),
      heldBySlotId: null,
      heldByClaimId: 'claim-1',
      heldAt: new Date(NOW.getTime() - HOUR_MS),
    });
    const expired = makeStory({
      id: 'expired',
      status: 'aired',
      airedAt: new Date(RETENTION_CUTOFF.getTime() - HOUR_MS),
    });
    storyRepo.rows.push(staleOpen, staleHeldMissing, freshHeldMissing, expired);
    itemRepo.rows.push(makeItem('expired', 'item-1'));

    const result = await service.sweep(NOW);

    expect(result).toEqual({
      parkedStale: 1,
      releasedHeldMissingSlot: 1,
      parkedHeldMissingSlotStale: 1,
      purgedStoryItems: 1,
      purgedAiredStories: 1,
      purgedRssArticles: 0,
    });
    expect(em.transactional).toHaveBeenCalledTimes(1);
    expect(em.getRepository).toHaveBeenCalledWith(StorySchema);
    expect(em.getRepository).toHaveBeenCalledWith(StoryItemSchema);
    expect(staleOpen.status).toBe('parked');
    expect(staleOpen.parkedReason).toBe('stale');
    expect(staleHeldMissing.status).toBe('parked');
    expect(staleHeldMissing.parkedReason).toBe('stale');
    expect(freshHeldMissing.status).toBe('approved');
    expect(freshHeldMissing.heldByClaimId).toBeNull();
    expect(storyRepo.rows.map((story) => story.id)).toEqual([
      'stale-open',
      'stale-held-missing',
      'fresh-held-missing',
    ]);
    expect(itemRepo.rows).toHaveLength(0);
  });

  it('does not invent a retention window for parked stories', async () => {
    const oldParked = makeStory({
      id: 'ancient-parked',
      status: 'parked',
      parkedReason: 'gate_failed',
      useByAt: new Date(NOW.getTime() - 365 * DAY_MS),
      airedAt: new Date(NOW.getTime() - 365 * DAY_MS),
      createdAt: new Date(NOW.getTime() - 365 * DAY_MS),
      gatedVersion: 0,
    });
    storyRepo.rows.push(oldParked);
    itemRepo.rows.push(makeItem('ancient-parked', 'item-1'));

    const result = await service.sweep(NOW);

    expect(result).toEqual(emptyResult());
    expect(oldParked.status).toBe('parked');
    expect(oldParked.parkedReason).toBe('gate_failed');
    expect(storyRepo.rows.map((story) => story.id)).toEqual(['ancient-parked']);
    expect(itemRepo.rows).toHaveLength(1);
  });

  it('purges RSS articles older than the seven-day raw window and keeps fresh and boundary rows', async () => {
    const oldArticle = makeArticle(
      'old-article',
      new Date(NOW.getTime() - 7 * DAY_MS - HOUR_MS),
    );
    const boundaryArticle = makeArticle(
      'boundary-article',
      new Date(NOW.getTime() - 7 * DAY_MS),
    );
    const freshArticle = makeArticle(
      'fresh-article',
      new Date(NOW.getTime() - 6 * DAY_MS),
    );
    articleRepo.rows.push(oldArticle, boundaryArticle, freshArticle);

    const result = await service.sweep(NOW);

    expect(result.purgedRssArticles).toBe(1);
    expect(articleRepo.rows.map((article) => article.id).sort()).toEqual([
      'boundary-article',
      'fresh-article',
    ]);
    expect(em.getRepository).toHaveBeenCalledWith(ArticleSchema);
    expect(articleRepo.nativeDelete).toHaveBeenCalledWith({
      publishedAt: {
        $lt: new Date(NOW.getTime() - 7 * DAY_MS),
      },
    });
  });
});
