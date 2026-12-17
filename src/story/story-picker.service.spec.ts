import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import { LockMode } from '@mikro-orm/core';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';
import {
  STORY_PICK_RNG,
  STORY_PICK_SOURCE_REPEAT_PENALTY,
  STORY_PICK_THEME_REPEAT_PENALTY,
  STORY_PICK_THEME_REPEAT_THRESHOLD,
  StoryHoldConflictError,
  StoryPickerService,
} from './story-picker.service';
import type { CommitAiredInput, PickForSlotInput } from './story.contract';
import { STORY_COOLDOWN_HOURS, STORY_USE_BY_HOURS } from './story.constants';
import type {
  ParkedReason,
  RedditStoryItemPayload,
  RssStoryItemPayload,
  SlotPick,
  StoryItemKind,
  StoryItemPayload,
  StoryKind,
  StoryStatus,
} from './types/story.types';
import type { SourceKind } from '../content/types/source.types';

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date('2026-12-17T12:00:00.000Z');
const TOKEN = 'claim-1';

type Where = Record<string, unknown>;
type FindOptions = {
  orderBy?: Record<string, 'asc' | 'desc'>;
  limit?: number;
  fields?: string[];
  lockMode?: LockMode;
  populate?: string[];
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
    if ('$ne' in condition) {
      if (value === null || value === undefined) return false;
      return !equalQueryValue(value, condition.$ne);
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
  findOne: jest.Mock<Promise<T | null>, [Where?, FindOptions?]>;
  nativeUpdate: jest.Mock<Promise<number>, [Where, Record<string, unknown>]>;
  nativeDelete: jest.Mock<Promise<number>, [Where]>;

  constructor(public rows: T[]) {
    this.find = jest.fn((where, options) =>
      Promise.resolve(this.findRows(where, options)),
    );
    this.findOne = jest.fn((where, options) =>
      Promise.resolve(this.findRows(where, options)[0] ?? null),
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

function redditPayload(
  overrides: Partial<RedditStoryItemPayload> = {},
): RedditStoryItemPayload {
  return {
    postKind: 'text',
    body: 'Complete reddit post body with every detail.',
    comments: [
      {
        id: 'comment-1',
        redditId: 'rc-1',
        author: 'commenter-1',
        body: 'Complete first comment.',
        score: 12,
        publishedAt: '2026-12-17T08:00:00.000Z',
        parentRedditId: null,
        isOp: false,
      },
      {
        id: 'comment-2',
        redditId: 'rc-2',
        author: 'commenter-2',
        body: 'Complete second comment.',
        score: 3,
        publishedAt: '2026-12-17T09:00:00.000Z',
        parentRedditId: 'rc-1',
        isOp: false,
      },
    ],
    linkSnapshot: {
      status: 'ok',
      canonicalUrl: 'https://example.com/link',
      finalUrl: 'https://example.com/link',
      title: 'Linked article',
      siteName: 'Example',
      author: 'Link Author',
      publishedAt: '2026-12-16T12:00:00.000Z',
      text: 'Complete link snapshot text.',
      truncated: false,
      images: [
        {
          position: 0,
          storedPath: 'media/link-0.png',
          sha256: 'link-sha',
          width: 640,
          height: 480,
          caption: 'Linked image',
          fetchStatus: 'stored',
        },
      ],
      failureCode: null,
      contentHash: 'link-content-hash',
    },
    media: [
      {
        id: 'media-1',
        position: 0,
        mediaKind: 'image',
        sourceUrl: 'https://i.example/img.png',
        storedPath: 'media/img.png',
        sha256: 'media-sha',
        width: 800,
        height: 600,
        fetchStatus: 'stored',
      },
    ],
    ...overrides,
  };
}

function rssPayload(
  overrides: Partial<RssStoryItemPayload> = {},
): RssStoryItemPayload {
  return {
    summary: 'Complete RSS summary.',
    content: 'Complete RSS article content.',
    publication: 'Daily Example',
    link: 'https://news.example/story',
    linkSnapshot: null,
    media: [],
    ...overrides,
  };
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
    overrides.kind ?? 'call_in',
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

interface ItemOverrides {
  id?: string;
  channelId?: string;
  itemKind?: StoryItemKind;
  itemId?: string;
  sourceKind?: SourceKind;
  sourceId?: string;
  sourceName?: string;
  title?: string;
  url?: string;
  author?: string | null;
  score?: number | null;
  publishedAt?: Date;
  payload?: StoryItemPayload;
  suppressed?: boolean;
  position?: number;
  addedAt?: Date;
}

function makeItem(storyId: string, overrides: ItemOverrides = {}): StoryItem {
  const itemKind = overrides.itemKind ?? 'reddit_post';
  const sourceKind =
    overrides.sourceKind ?? (itemKind === 'reddit_post' ? 'reddit' : 'rss');
  const sourceId =
    overrides.sourceId ?? (sourceKind === 'reddit' ? 'sub-1' : 'feed-a');
  const position = overrides.position ?? 0;
  const payload =
    overrides.payload ??
    (itemKind === 'reddit_post' ? redditPayload() : rssPayload());
  const item = new StoryItem(
    overrides.channelId ?? 'channel-1',
    storyId,
    itemKind,
    overrides.itemId ?? `item-${position}`,
    sourceKind,
    sourceId,
    overrides.sourceName ?? (sourceKind === 'reddit' ? 'r/one' : 'Feed A'),
    overrides.title ?? 'Included item title',
    overrides.url ?? 'https://example.com/item',
    overrides.publishedAt ?? new Date(NOW.getTime() - HOUR_MS),
    payload,
    position,
    overrides.id ?? `${storyId}:item:${position}`,
    overrides.addedAt ?? new Date(NOW.getTime() - HOUR_MS),
  );
  item.author = 'author' in overrides ? (overrides.author ?? null) : 'author-1';
  item.score = 'score' in overrides ? (overrides.score ?? null) : 10;
  item.suppressed = overrides.suppressed ?? false;
  return item;
}

function callInSlot(overrides: Partial<SlotPick> = {}): SlotPick {
  return {
    id: 'slot-1',
    kind: 'call_in',
    storyCount: 1,
    maxItemsPerSource: null,
    allowFieldReporter: false,
    sources: [
      { kind: 'reddit', id: 'sub-1' },
      { kind: 'reddit', id: 'sub-2' },
      { kind: 'reddit', id: 'sub-a' },
      { kind: 'reddit', id: 'sub-b' },
      { kind: 'reddit', id: 'sub-3' },
    ],
    ...overrides,
  };
}

function newsSlot(overrides: Partial<SlotPick> = {}): SlotPick {
  return {
    id: 'slot-news',
    kind: 'news_roundup',
    storyCount: 2,
    maxItemsPerSource: null,
    allowFieldReporter: false,
    sources: [
      { kind: 'rss', id: 'feed-a' },
      { kind: 'rss', id: 'feed-b' },
    ],
    ...overrides,
  };
}

function pickInput(
  slot: SlotPick,
  overrides: Partial<PickForSlotInput> = {},
): PickForSlotInput {
  return {
    channelId: 'channel-1',
    slot,
    holdToken: TOKEN,
    ...overrides,
  };
}

describe('StoryPickerService', () => {
  let service: StoryPickerService;
  let storyRepo: FakeRepo<Story>;
  let itemRepo: FakeRepo<StoryItem>;
  let channelRepo: FakeRepo<{ id: string; bufferClaimId: string | null }>;
  let em: FakeEm;
  let rng: jest.Mock<number, []>;

  beforeEach(async () => {
    storyRepo = new FakeRepo<Story>([]);
    itemRepo = new FakeRepo<StoryItem>([]);
    channelRepo = new FakeRepo([{ id: 'channel-1', bufferClaimId: TOKEN }]);
    em = {
      transactional: jest.fn<
        Promise<unknown>,
        [(tx: unknown) => Promise<unknown>]
      >(),
      getRepository: jest.fn<unknown, [unknown]>((schema: unknown) => {
        if (schema === StorySchema) return storyRepo;
        if (schema === StoryItemSchema) return itemRepo;
        if (schema === ChannelSchema) return channelRepo;
        throw new Error('unexpected schema');
      }),
    };
    em.transactional.mockImplementation(
      async (callback: (tx: unknown) => Promise<unknown>) => callback(em),
    );
    rng = jest.fn(() => 0.5);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StoryPickerService,
        {
          provide: getRepositoryToken(StorySchema),
          useValue: storyRepo,
        },
        {
          provide: getRepositoryToken(StoryItemSchema),
          useValue: itemRepo,
        },
        { provide: EntityManager, useValue: em },
        { provide: STORY_PICK_RNG, useValue: rng },
      ],
    }).compile();

    service = module.get<StoryPickerService>(StoryPickerService);
  });

  describe('pickForSlot call-in', () => {
    it('locks the channel and rejects when the caller no longer owns the buffer claim', async () => {
      const approved = makeStory({ id: 'story-1' });
      const otherHeld = makeStory({
        id: 'story-other',
        status: 'held',
        heldBySlotId: 'slot-other',
        heldByClaimId: 'other-claim',
      });
      storyRepo.rows.push(approved, otherHeld);
      itemRepo.rows.push(makeItem('story-1'), makeItem('story-other'));
      channelRepo.rows[0].bufferClaimId = 'other-claim';

      await expect(
        service.pickForSlot(pickInput(callInSlot()), NOW),
      ).rejects.toBeInstanceOf(StoryHoldConflictError);

      expect(approved.status).toBe('approved');
      expect(otherHeld.status).toBe('held');
      expect(otherHeld.heldByClaimId).toBe('other-claim');
      expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
      expect(channelRepo.findOne).toHaveBeenCalledWith(
        { id: 'channel-1' },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
    });

    it('rejects when the channel row is missing', async () => {
      channelRepo.rows.splice(0, channelRepo.rows.length);
      storyRepo.rows.push(makeStory({ id: 'story-1' }));
      itemRepo.rows.push(makeItem('story-1'));

      await expect(
        service.pickForSlot(pickInput(callInSlot()), NOW),
      ).rejects.toBeInstanceOf(StoryHoldConflictError);
      expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
    });

    it('holds one eligible story and returns all of its included material', async () => {
      const eligible = makeStory({
        id: 'story-1',
        title: 'Council vote splits residents',
        qualityScore: 83,
        useByAt: new Date(NOW.getTime() + 7 * 24 * HOUR_MS),
        updatedAt: new Date(NOW.getTime() - HOUR_MS),
      });
      const suppressed = makeItem('story-1', {
        itemId: 'item-suppressed',
        position: 1,
        suppressed: true,
        payload: redditPayload({ body: 'Should not be returned.' }),
      });
      const first = makeItem('story-1', {
        itemId: 'item-first',
        position: 0,
        title: 'First item',
        payload: redditPayload(),
      });
      const second = makeItem('story-1', {
        itemId: 'item-second',
        position: 2,
        title: 'Second item',
        author: null,
        score: null,
        payload: redditPayload({ body: 'Second complete body.' }),
      });

      const ineligible = [
        makeStory({ id: 'wrong-channel', channelId: 'channel-2' }),
        makeStory({ id: 'wrong-kind', kind: 'news_roundup' }),
        makeStory({ id: 'open-story', status: 'open', gatedVersion: 0 }),
        makeStory({
          id: 'parked-story',
          status: 'parked',
          parkedReason: 'gate_failed',
        }),
        makeStory({
          id: 'aired-story',
          status: 'aired',
          airedAt: new Date(NOW.getTime() - HOUR_MS),
        }),
        makeStory({
          id: 'held-current',
          status: 'held',
          heldBySlotId: 'slot-x',
          heldByClaimId: TOKEN,
        }),
        makeStory({
          id: 'stale-story',
          useByAt: new Date(NOW.getTime()),
        }),
        makeStory({
          id: 'other-source-story',
        }),
      ];
      storyRepo.rows.push(eligible, ...ineligible);
      itemRepo.rows.push(suppressed, second, first);
      itemRepo.rows.push(
        makeItem('other-source-story', { sourceId: 'sub-other' }),
      );

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result).toEqual({
        stories: [
          {
            id: 'story-1',
            kind: 'call_in',
            title: 'Council vote splits residents',
            score: 83,
            items: [
              {
                itemKind: 'reddit_post',
                itemId: 'item-first',
                sourceKind: 'reddit',
                sourceId: 'sub-1',
                sourceName: 'r/one',
                title: 'First item',
                url: 'https://example.com/item',
                author: 'author-1',
                score: 10,
                publishedAt: new Date(NOW.getTime() - HOUR_MS),
                payload: redditPayload(),
              },
              {
                itemKind: 'reddit_post',
                itemId: 'item-second',
                sourceKind: 'reddit',
                sourceId: 'sub-1',
                sourceName: 'r/one',
                title: 'Second item',
                url: 'https://example.com/item',
                author: null,
                score: null,
                publishedAt: new Date(NOW.getTime() - HOUR_MS),
                payload: redditPayload({ body: 'Second complete body.' }),
              },
            ],
          },
        ],
      });
      expect('reporterStoryId' in result).toBe(false);
      expect(em.transactional).toHaveBeenCalledTimes(1);
      expect(eligible.status).toBe('held');
      expect(eligible.heldBySlotId).toBe('slot-1');
      expect(eligible.heldByClaimId).toBe(TOKEN);
      expect(eligible.heldAt?.getTime()).toBe(NOW.getTime());
      expect(eligible.updatedAt.getTime()).toBe(NOW.getTime());
      expect(eligible.gatedVersion).toBe(1);

      const locked = storyRepo.find.mock.calls.find(
        ([, options]) => options?.lockMode === LockMode.PESSIMISTIC_WRITE,
      );
      expect(locked).toBeDefined();
      expect(locked?.[0]).toMatchObject({
        channelId: 'channel-1',
        kind: 'call_in',
        status: 'approved',
        useByAt: { $gt: NOW },
      });
      expect((locked?.[0] as { id: { $in: string[] } }).id.$in).toEqual(
        expect.arrayContaining(['story-1']),
      );
      const holdUpdate = storyRepo.nativeUpdate.mock.calls.find(
        ([where]) => where.id === 'story-1',
      );
      expect(holdUpdate?.[0]).toEqual({
        id: 'story-1',
        channelId: 'channel-1',
        kind: 'call_in',
        status: 'approved',
        useByAt: { $gt: NOW },
      });
      expect(holdUpdate?.[1]).toEqual({
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: NOW,
        updatedAt: NOW,
      });
    });

    it('picks exactly one story for call-in even if storyCount is larger', async () => {
      for (const id of ['story-1', 'story-2']) {
        storyRepo.rows.push(makeStory({ id }));
        itemRepo.rows.push(makeItem(id));
      }

      const result = await service.pickForSlot(
        pickInput(callInSlot({ storyCount: 3 })),
        NOW,
      );

      expect(result.stories).toHaveLength(1);
      expect(
        storyRepo.rows.filter((story) => story.status === 'held'),
      ).toHaveLength(1);
    });

    it('requires every included item to be from the slot sources and a matching kind', async () => {
      const mixed = makeStory({
        id: 'mixed-sources',
        title: 'Mixed source story',
      });
      const wrongKind = makeStory({
        id: 'wrong-item-kind',
        title: 'Wrong item kind',
      });
      const allSuppressed = makeStory({
        id: 'all-suppressed',
        title: 'All suppressed',
      });
      const rssSourceInCallIn = makeStory({
        id: 'rss-source',
        title: 'RSS source',
      });
      storyRepo.rows.push(mixed, wrongKind, allSuppressed, rssSourceInCallIn);
      itemRepo.rows.push(
        makeItem('mixed-sources', {
          itemId: 'a',
          position: 0,
          sourceId: 'sub-1',
        }),
        makeItem('mixed-sources', {
          itemId: 'b',
          position: 1,
          sourceId: 'sub-other',
        }),
        makeItem('wrong-item-kind', {
          itemKind: 'rss_article',
          sourceKind: 'rss',
          sourceId: 'feed-a',
        }),
        makeItem('all-suppressed', { suppressed: true }),
        makeItem('rss-source', {
          itemKind: 'rss_article',
          sourceKind: 'rss',
          sourceId: 'feed-a',
        }),
      );

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result).toEqual({ stories: [] });
      expect(
        storyRepo.nativeUpdate.mock.calls.filter(
          ([where]) => typeof where.id === 'string',
        ),
      ).toHaveLength(0);
    });

    it('returns an empty result when there are no candidates', async () => {
      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result).toEqual({ stories: [] });
      expect('reporterStoryId' in result).toBe(false);
      expect(em.transactional).toHaveBeenCalledTimes(1);
    });

    it('does not treat useByAt exactly now as fresh', async () => {
      storyRepo.rows.push(
        makeStory({ id: 'at-boundary', useByAt: new Date(NOW.getTime()) }),
      );
      itemRepo.rows.push(makeItem('at-boundary'));

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories).toEqual([]);
    });
  });

  describe('pickForSlot stale claim holds', () => {
    it('releases same-channel holds from another claim before selecting and leaves other channels and current holds alone', async () => {
      const staleOld = makeStory({
        id: 'stale-old',
        status: 'held',
        heldBySlotId: 'slot-9',
        heldByClaimId: 'old-claim',
        heldAt: new Date(NOW.getTime() - HOUR_MS),
        useByAt: new Date(NOW.getTime() - HOUR_MS),
      });
      const staleUnclaimed = makeStory({
        id: 'stale-unclaimed',
        status: 'held',
        heldBySlotId: 'slot-8',
        heldByClaimId: null,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
        useByAt: new Date(NOW.getTime() - HOUR_MS),
      });
      const otherChannel = makeStory({
        id: 'other-channel-held',
        channelId: 'channel-2',
        status: 'held',
        heldBySlotId: 'slot-2',
        heldByClaimId: 'old-claim',
      });
      const currentHold = makeStory({
        id: 'current-hold',
        status: 'held',
        heldBySlotId: 'slot-x',
        heldByClaimId: TOKEN,
      });
      const eligible = makeStory({ id: 'eligible' });
      storyRepo.rows.push(
        staleOld,
        staleUnclaimed,
        otherChannel,
        currentHold,
        eligible,
      );
      itemRepo.rows.push(
        makeItem('stale-old'),
        makeItem('stale-unclaimed'),
        makeItem('other-channel-held'),
        makeItem('current-hold'),
        makeItem('eligible'),
      );

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['eligible']);
      expect(staleOld.status).toBe('approved');
      expect(staleOld.heldBySlotId).toBeNull();
      expect(staleOld.heldByClaimId).toBeNull();
      expect(staleOld.heldAt).toBeNull();
      expect(staleUnclaimed.status).toBe('approved');
      expect(staleUnclaimed.heldBySlotId).toBeNull();
      expect(staleUnclaimed.heldByClaimId).toBeNull();
      expect(otherChannel.status).toBe('held');
      expect(otherChannel.heldByClaimId).toBe('old-claim');
      expect(currentHold.status).toBe('held');
      expect(currentHold.heldByClaimId).toBe(TOKEN);
      expect(eligible.heldByClaimId).toBe(TOKEN);
      const releases = storyRepo.nativeUpdate.mock.calls.filter(
        ([where]) => where.status === 'held' && where.channelId === 'channel-1',
      );
      expect(releases).toHaveLength(2);
      for (const [, update] of releases) {
        expect(update).toEqual({
          status: 'approved',
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          parkedReason: null,
          updatedAt: NOW,
        });
      }
    });

    it('releases a fresh stale-claim hold and can then pick it again', async () => {
      const story = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-old',
        heldByClaimId: 'old-claim',
        heldAt: new Date(NOW.getTime() - HOUR_MS),
      });
      storyRepo.rows.push(story);
      itemRepo.rows.push(makeItem('story-1'));

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((entry) => entry.id)).toEqual(['story-1']);
      expect(story.status).toBe('held');
      expect(story.heldBySlotId).toBe('slot-1');
      expect(story.heldByClaimId).toBe(TOKEN);
      expect(story.heldAt?.getTime()).toBe(NOW.getTime());
    });
  });

  describe('pickForSlot call-in anti-repeat and weights', () => {
    it('prefers a clean candidate over a higher-scoring source repeat', async () => {
      const aired = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'Airport expansion vote',
        airedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      });
      const repeat = makeStory({
        id: 'repeat',
        title: 'Harbour ferry schedule',
        qualityScore: 100,
      });
      const clean = makeStory({
        id: 'clean',
        title: 'Museum funding debate',
        qualityScore: 0,
      });
      storyRepo.rows.push(aired, repeat, clean);
      itemRepo.rows.push(
        makeItem('aired-1', { sourceId: 'sub-1' }),
        makeItem('repeat', { sourceId: 'sub-1' }),
        makeItem('clean', { sourceId: 'sub-2' }),
      );
      rng.mockReturnValue(0);

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['clean']);
    });

    it('prefers a clean candidate over a higher-scoring theme repeat', async () => {
      const aired = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'oak river bridge',
        airedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      });
      const repeat = makeStory({
        id: 'repeat',
        title: 'oak river bridge tonight',
        qualityScore: 100,
      });
      const clean = makeStory({
        id: 'clean',
        title: 'school board election',
        qualityScore: 0,
      });
      storyRepo.rows.push(aired, repeat, clean);
      itemRepo.rows.push(
        makeItem('aired-1', { sourceId: 'sub-old' }),
        makeItem('repeat', { sourceId: 'sub-a' }),
        makeItem('clean', { sourceId: 'sub-b' }),
      );
      rng.mockReturnValue(0);

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['clean']);
      expect(STORY_PICK_THEME_REPEAT_THRESHOLD).toBe(0.5);
    });

    it('does not penalize a title similarity exactly at the picker threshold', async () => {
      const aired = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'oak river bridge',
        airedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      });
      const atThreshold = makeStory({
        id: 'at-threshold',
        title: 'oak river budget',
        qualityScore: 99,
      });
      const clean = makeStory({
        id: 'clean',
        title: 'school board election',
        qualityScore: 0,
      });
      storyRepo.rows.push(aired, atThreshold, clean);
      itemRepo.rows.push(
        makeItem('aired-1', { sourceId: 'sub-old' }),
        makeItem('at-threshold', { sourceId: 'sub-a' }),
        makeItem('clean', { sourceId: 'sub-b' }),
      );
      rng.mockReturnValue(0.01);

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['at-threshold']);
    });

    it('penalizes a theme match above the picker threshold distinct from grouping', async () => {
      const aired = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'oak river bridge',
        airedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      });
      const aboveThreshold = makeStory({
        id: 'above-threshold',
        title: 'oak river bridge tonight',
        qualityScore: 99,
      });
      const clean = makeStory({
        id: 'clean',
        title: 'school board election',
        qualityScore: 0,
      });
      storyRepo.rows.push(aired, aboveThreshold, clean);
      itemRepo.rows.push(
        makeItem('aired-1', { sourceId: 'sub-old' }),
        makeItem('above-threshold', { sourceId: 'sub-a' }),
        makeItem('clean', { sourceId: 'sub-b' }),
      );
      rng.mockReturnValue(0.01);

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['clean']);
    });

    it('penalizes only the last two aired call-in stories by airedAt', async () => {
      const thirdLast = makeStory({
        id: 'aired-3',
        status: 'aired',
        title: 'oak river bridge',
        airedAt: new Date(NOW.getTime() - 30 * HOUR_MS),
      });
      const secondLast = makeStory({
        id: 'aired-2',
        status: 'aired',
        title: 'zebra crossing plan',
        airedAt: new Date(NOW.getTime() - 20 * HOUR_MS),
      });
      const last = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'ferry timetable change',
        airedAt: new Date(NOW.getTime() - 10 * HOUR_MS),
      });
      const candidate = makeStory({
        id: 'candidate',
        title: 'oak river bridge',
        qualityScore: 90,
      });
      const clean = makeStory({
        id: 'clean',
        title: 'library roof repairs',
        qualityScore: 0,
      });
      storyRepo.rows.push(thirdLast, secondLast, last, candidate, clean);
      itemRepo.rows.push(
        makeItem('aired-3', { sourceId: 'sub-3' }),
        makeItem('aired-2', { sourceId: 'sub-2' }),
        makeItem('aired-1', { sourceId: 'sub-1' }),
        makeItem('candidate', { sourceId: 'sub-3' }),
        makeItem('clean', { sourceId: 'sub-b' }),
      );
      rng.mockReturnValue(0.01);

      const result = await service.pickForSlot(pickInput(callInSlot()), NOW);

      expect(result.stories.map((story) => story.id)).toEqual(['candidate']);
      const historyFind = storyRepo.find.mock.calls.find(
        ([where, options]) => where?.status === 'aired' && options?.limit === 2,
      );
      expect(historyFind?.[1]).toEqual({
        orderBy: { airedAt: 'desc' },
        limit: 2,
      });
    });

    it('uses penalties when every candidate repeats, so a source-only repeat beats source and theme', async () => {
      const aired = makeStory({
        id: 'aired-1',
        status: 'aired',
        title: 'oak river bridge',
        airedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      });
      const both = makeStory({
        id: 'story-a',
        title: 'oak river bridge tonight',
        qualityScore: 50,
      });
      const sourceOnly = makeStory({
        id: 'story-b',
        title: 'school board election',
        qualityScore: 50,
      });
      storyRepo.rows.push(aired, both, sourceOnly);
      itemRepo.rows.push(
        makeItem('aired-1', { sourceId: 'sub-1' }),
        makeItem('story-a', { sourceId: 'sub-1' }),
        makeItem('story-b', { sourceId: 'sub-1' }),
      );
      expect(STORY_PICK_SOURCE_REPEAT_PENALTY).toBeLessThan(1);
      expect(STORY_PICK_THEME_REPEAT_PENALTY).toBeLessThan(1);

      rng.mockReturnValue(0.5);
      const first = await service.pickForSlot(pickInput(callInSlot()), NOW);
      expect(first.stories.map((story) => story.id)).toEqual(['story-b']);

      await service.releaseHolds(
        { storyIds: ['story-a', 'story-b'], holdToken: TOKEN },
        NOW,
      );
      rng.mockReturnValue(0.1);
      const second = await service.pickForSlot(pickInput(callInSlot()), NOW);
      expect(second.stories.map((story) => story.id)).toEqual(['story-a']);
    });

    it('weights picks toward higher quality scores', async () => {
      const high = makeStory({
        id: 'high',
        title: 'High quality story',
        qualityScore: 90,
        useByAt: new Date(NOW.getTime() + STORY_USE_BY_HOURS.call_in * HOUR_MS),
      });
      const low = makeStory({
        id: 'low',
        title: 'Low quality story',
        qualityScore: 10,
        useByAt: new Date(NOW.getTime() + STORY_USE_BY_HOURS.call_in * HOUR_MS),
      });
      storyRepo.rows.push(high, low);
      itemRepo.rows.push(
        makeItem('high', { sourceId: 'sub-1' }),
        makeItem('low', { sourceId: 'sub-1' }),
      );

      let highCount = 0;
      for (let index = 0; index < 20; index += 1) {
        rng.mockReturnValue(index / 20 + 0.025);
        const result = await service.pickForSlot(pickInput(callInSlot()), NOW);
        expect(result.stories).toHaveLength(1);
        if (result.stories[0].id === 'high') highCount += 1;
        await service.releaseHolds(
          { storyIds: ['high', 'low'], holdToken: TOKEN },
          NOW,
        );
      }

      expect(highCount).toBeGreaterThan(15);
    });

    it('weights picks toward fresher stories', async () => {
      const fresh = makeStory({
        id: 'fresh',
        title: 'Fresh story',
        qualityScore: 50,
        useByAt: new Date(NOW.getTime() + STORY_USE_BY_HOURS.call_in * HOUR_MS),
      });
      const nearlyStale = makeStory({
        id: 'nearly-stale',
        title: 'Nearly stale story',
        qualityScore: 50,
        useByAt: new Date(NOW.getTime() + HOUR_MS),
      });
      storyRepo.rows.push(fresh, nearlyStale);
      itemRepo.rows.push(
        makeItem('fresh', { sourceId: 'sub-1' }),
        makeItem('nearly-stale', { sourceId: 'sub-1' }),
      );

      let freshCount = 0;
      for (let index = 0; index < 20; index += 1) {
        rng.mockReturnValue(index / 20 + 0.025);
        const result = await service.pickForSlot(pickInput(callInSlot()), NOW);
        expect(result.stories).toHaveLength(1);
        if (result.stories[0].id === 'fresh') freshCount += 1;
        await service.releaseHolds(
          { storyIds: ['fresh', 'nearly-stale'], holdToken: TOKEN },
          NOW,
        );
      }

      expect(freshCount).toBeGreaterThan(10);
    });

    it('injects a deterministic RNG and clamps out-of-range values', async () => {
      const first = makeStory({ id: 'first', title: 'First story' });
      const second = makeStory({ id: 'second', title: 'Second story' });
      storyRepo.rows.push(first, second);
      itemRepo.rows.push(
        makeItem('first', { sourceId: 'sub-1' }),
        makeItem('second', { sourceId: 'sub-1' }),
      );

      rng.mockReturnValue(NaN);
      const nanResult = await service.pickForSlot(pickInput(callInSlot()), NOW);
      expect(nanResult.stories).toHaveLength(1);
      expect(rng).toHaveBeenCalled();

      await service.releaseHolds(
        { storyIds: ['first', 'second'], holdToken: TOKEN },
        NOW,
      );
      rng.mockReturnValue(2);
      const overResult = await service.pickForSlot(
        pickInput(callInSlot()),
        NOW,
      );
      expect(overResult.stories).toHaveLength(1);
    });
  });

  describe('pickForSlot news', () => {
    it('picks up to storyCount ordered by freshness then quality score', async () => {
      const freshest = makeStory({
        id: 'freshest',
        kind: 'news_roundup',
        qualityScore: 10,
        useByAt: new Date(NOW.getTime() + 40 * HOUR_MS),
      });
      const highQuality = makeStory({
        id: 'high-quality',
        kind: 'news_roundup',
        qualityScore: 95,
        useByAt: new Date(NOW.getTime() + 30 * HOUR_MS),
      });
      const older = makeStory({
        id: 'older',
        kind: 'news_roundup',
        qualityScore: 99,
        useByAt: new Date(NOW.getTime() + 20 * HOUR_MS),
      });
      const tiedQualityLow = makeStory({
        id: 'tied-quality-low',
        kind: 'news_roundup',
        qualityScore: 20,
        useByAt: new Date(NOW.getTime() + 10 * HOUR_MS),
      });
      storyRepo.rows.push(freshest, highQuality, older, tiedQualityLow);
      itemRepo.rows.push(
        makeItem('freshest', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('high-quality', {
          itemKind: 'rss_article',
          sourceId: 'feed-b',
        }),
        makeItem('older', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('tied-quality-low', {
          itemKind: 'rss_article',
          sourceId: 'feed-b',
        }),
      );

      const result = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 2 })),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual([
        'freshest',
        'high-quality',
      ]);
      expect(result.stories.map((story) => story.score)).toEqual([10, 95]);
      expect(rng).not.toHaveBeenCalled();
      expect(storyRepo.rows.find((story) => story.id === 'older')?.status).toBe(
        'approved',
      );
    });

    it('orders quality score before source mix when freshness ties, and source mix before id', async () => {
      const feedA1 = makeStory({
        id: 'story-1',
        kind: 'news_roundup',
        qualityScore: 50,
        useByAt: new Date(NOW.getTime() + 24 * HOUR_MS),
      });
      const feedA2 = makeStory({
        id: 'story-2',
        kind: 'news_roundup',
        qualityScore: 50,
        useByAt: new Date(NOW.getTime() + 24 * HOUR_MS),
      });
      const feedB = makeStory({
        id: 'story-3',
        kind: 'news_roundup',
        qualityScore: 50,
        useByAt: new Date(NOW.getTime() + 24 * HOUR_MS),
      });
      const higherQuality = makeStory({
        id: 'story-4',
        kind: 'news_roundup',
        qualityScore: 90,
        useByAt: new Date(NOW.getTime() + 24 * HOUR_MS),
      });
      storyRepo.rows.push(feedA1, feedA2, feedB, higherQuality);
      itemRepo.rows.push(
        makeItem('story-1', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('story-2', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('story-3', { itemKind: 'rss_article', sourceId: 'feed-b' }),
        makeItem('story-4', { itemKind: 'rss_article', sourceId: 'feed-a' }),
      );

      const result = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 3 })),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual([
        'story-4',
        'story-3',
        'story-1',
      ]);
    });

    it('respects maxItemsPerSource across picked stories', async () => {
      const a1 = makeStory({
        id: 'a-1',
        kind: 'news_roundup',
        qualityScore: 90,
        useByAt: new Date(NOW.getTime() + 40 * HOUR_MS),
      });
      const a2 = makeStory({
        id: 'a-2',
        kind: 'news_roundup',
        qualityScore: 80,
        useByAt: new Date(NOW.getTime() + 39 * HOUR_MS),
      });
      const b1 = makeStory({
        id: 'b-1',
        kind: 'news_roundup',
        qualityScore: 10,
        useByAt: new Date(NOW.getTime() + 10 * HOUR_MS),
      });
      const c1 = makeStory({
        id: 'c-1',
        kind: 'news_roundup',
        qualityScore: 5,
        useByAt: new Date(NOW.getTime() + 5 * HOUR_MS),
      });
      storyRepo.rows.push(a1, a2, b1, c1);
      itemRepo.rows.push(
        makeItem('a-1', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('a-2', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('b-1', { itemKind: 'rss_article', sourceId: 'feed-b' }),
        makeItem('c-1', { itemKind: 'rss_article', sourceId: 'feed-c' }),
      );

      const result = await service.pickForSlot(
        pickInput(
          newsSlot({
            storyCount: 3,
            maxItemsPerSource: 1,
            sources: [
              { kind: 'rss', id: 'feed-a' },
              { kind: 'rss', id: 'feed-b' },
              { kind: 'rss', id: 'feed-c' },
            ],
          }),
        ),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual([
        'a-1',
        'b-1',
        'c-1',
      ]);
      expect(
        result.stories.filter((story) =>
          story.items.some((item) => item.sourceId === 'feed-a'),
        ),
      ).toHaveLength(1);
    });

    it('counts all sources of a multi-source story toward the cap and source mix', async () => {
      const shared = makeStory({
        id: 'shared',
        kind: 'news_roundup',
        qualityScore: 90,
        useByAt: new Date(NOW.getTime() + 40 * HOUR_MS),
      });
      const feedAOnly = makeStory({
        id: 'a-only',
        kind: 'news_roundup',
        qualityScore: 80,
        useByAt: new Date(NOW.getTime() + 30 * HOUR_MS),
      });
      const feedBOnly = makeStory({
        id: 'b-only',
        kind: 'news_roundup',
        qualityScore: 70,
        useByAt: new Date(NOW.getTime() + 20 * HOUR_MS),
      });
      storyRepo.rows.push(shared, feedAOnly, feedBOnly);
      itemRepo.rows.push(
        makeItem('shared', {
          itemId: 's1',
          position: 0,
          itemKind: 'rss_article',
          sourceId: 'feed-a',
        }),
        makeItem('shared', {
          itemId: 's2',
          position: 1,
          itemKind: 'rss_article',
          sourceId: 'feed-b',
        }),
        makeItem('a-only', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('b-only', { itemKind: 'rss_article', sourceId: 'feed-b' }),
      );

      const result = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 2, maxItemsPerSource: 1 })),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual(['shared']);
    });

    it('only picks same-channel, same-kind, fresh RSS stories from slot sources with included items', async () => {
      const eligible = makeStory({
        id: 'eligible',
        kind: 'news_roundup',
        title: 'Eligible news',
      });
      const candidates = [
        makeStory({
          id: 'wrong-channel',
          channelId: 'channel-2',
          kind: 'news_roundup',
        }),
        makeStory({ id: 'wrong-kind', kind: 'call_in' }),
        makeStory({
          id: 'stale-news',
          kind: 'news_roundup',
          useByAt: new Date(NOW.getTime()),
        }),
        makeStory({ id: 'other-source-news', kind: 'news_roundup' }),
        makeStory({ id: 'no-items-news', kind: 'news_roundup' }),
        makeStory({ id: 'reddit-items-news', kind: 'news_roundup' }),
        makeStory({ id: 'mixed-news', kind: 'news_roundup' }),
        makeStory({ id: 'suppressed-only-news', kind: 'news_roundup' }),
      ];
      storyRepo.rows.push(eligible, ...candidates);
      itemRepo.rows.push(
        makeItem('eligible', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('wrong-channel', {
          channelId: 'channel-2',
          itemKind: 'rss_article',
          sourceId: 'feed-a',
        }),
        makeItem('wrong-kind', { itemKind: 'reddit_post', sourceId: 'sub-1' }),
        makeItem('stale-news', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('other-source-news', {
          itemKind: 'rss_article',
          sourceId: 'feed-other',
        }),
        makeItem('reddit-items-news', {
          itemKind: 'reddit_post',
          sourceId: 'sub-1',
        }),
        makeItem('mixed-news', {
          itemId: 'm1',
          position: 0,
          itemKind: 'rss_article',
          sourceId: 'feed-a',
        }),
        makeItem('mixed-news', {
          itemId: 'm2',
          position: 1,
          itemKind: 'rss_article',
          sourceId: 'feed-other',
        }),
        makeItem('suppressed-only-news', {
          itemKind: 'rss_article',
          sourceId: 'feed-a',
          suppressed: true,
        }),
      );

      const result = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 3 })),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual(['eligible']);
    });

    it('picks one or fewer stories when storyCount cannot be matched and returns empty at zero', async () => {
      const only = makeStory({
        id: 'only',
        kind: 'news_roundup',
      });
      storyRepo.rows.push(only);
      itemRepo.rows.push(
        makeItem('only', { itemKind: 'rss_article', sourceId: 'feed-a' }),
      );

      const partial = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 3 })),
        NOW,
      );
      expect(partial.stories.map((story) => story.id)).toEqual(['only']);

      only.status = 'approved';
      only.heldBySlotId = null;
      only.heldByClaimId = null;
      only.heldAt = null;
      await service.releaseHolds({ storyIds: ['only'], holdToken: TOKEN }, NOW);
      only.useByAt = new Date(NOW.getTime());
      const none = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 3 })),
        NOW,
      );
      expect(none).toEqual({ stories: [] });
    });

    it('chooses one reporterStoryId from chosen suitable stories only when allowed', async () => {
      const first = makeStory({
        id: 'first',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 40 * HOUR_MS),
        reporterSuitable: false,
      });
      const suitable = makeStory({
        id: 'suitable',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 30 * HOUR_MS),
        reporterSuitable: true,
      });
      const suitable2 = makeStory({
        id: 'suitable-2',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 20 * HOUR_MS),
        reporterSuitable: true,
      });
      const unchosenSuitable = makeStory({
        id: 'unchosen-suitable',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 10 * HOUR_MS),
        reporterSuitable: true,
      });
      storyRepo.rows.push(first, suitable, suitable2, unchosenSuitable);
      itemRepo.rows.push(
        makeItem('first', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('suitable', { itemKind: 'rss_article', sourceId: 'feed-b' }),
        makeItem('suitable-2', { itemKind: 'rss_article', sourceId: 'feed-a' }),
        makeItem('unchosen-suitable', {
          itemKind: 'rss_article',
          sourceId: 'feed-b',
        }),
      );

      const allowed = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 2, allowFieldReporter: true })),
        NOW,
      );
      expect(allowed.stories.map((story) => story.id)).toEqual([
        'first',
        'suitable',
      ]);
      expect(allowed.reporterStoryId).toBe('suitable');

      await service.releaseHolds(
        {
          storyIds: allowed.stories.map((story) => story.id),
          holdToken: TOKEN,
        },
        NOW,
      );
      const disallowed = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 2, allowFieldReporter: false })),
        NOW,
      );
      expect(disallowed.stories.map((story) => story.id)).toEqual([
        'first',
        'suitable',
      ]);
      expect('reporterStoryId' in disallowed).toBe(false);
    });

    it('omits reporterStoryId when no chosen story is reporterSuitable', async () => {
      const freshNotSuitable = makeStory({
        id: 'fresh-not-suitable',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 40 * HOUR_MS),
        reporterSuitable: false,
      });
      const olderSuitable = makeStory({
        id: 'older-suitable',
        kind: 'news_roundup',
        useByAt: new Date(NOW.getTime() + 20 * HOUR_MS),
        reporterSuitable: true,
      });
      storyRepo.rows.push(freshNotSuitable, olderSuitable);
      itemRepo.rows.push(
        makeItem('fresh-not-suitable', {
          itemKind: 'rss_article',
          sourceId: 'feed-a',
        }),
        makeItem('older-suitable', {
          itemKind: 'rss_article',
          sourceId: 'feed-b',
        }),
      );

      const result = await service.pickForSlot(
        pickInput(newsSlot({ storyCount: 1, allowFieldReporter: true })),
        NOW,
      );

      expect(result.stories.map((story) => story.id)).toEqual([
        'fresh-not-suitable',
      ]);
      expect('reporterStoryId' in result).toBe(false);
    });
  });

  describe('pickForSlot conflicts', () => {
    it('throws a typed conflict and does not return a result when a hold conditional update affects no row', async () => {
      storyRepo.rows.push(makeStory({ id: 'story-1' }));
      itemRepo.rows.push(makeItem('story-1'));
      storyRepo.nativeUpdate.mockImplementation((where) =>
        Promise.resolve(
          where.id === 'story-1' && where.status === 'approved' ? 0 : 1,
        ),
      );

      await expect(
        service.pickForSlot(pickInput(callInSlot()), NOW),
      ).rejects.toBeInstanceOf(StoryHoldConflictError);
      expect(em.transactional).toHaveBeenCalledTimes(1);
    });

    it('locks and refetches candidates inside the transaction', async () => {
      storyRepo.rows.push(makeStory({ id: 'story-1' }));
      itemRepo.rows.push(makeItem('story-1'));

      await service.pickForSlot(pickInput(callInSlot()), NOW);

      const findCalls = storyRepo.find.mock.calls;
      const initial = findCalls.find(
        ([where, options]) =>
          where?.status === 'approved' &&
          where?.channelId === 'channel-1' &&
          !options?.lockMode,
      );
      const locked = findCalls.find(
        ([, options]) => options?.lockMode === LockMode.PESSIMISTIC_WRITE,
      );
      expect(initial).toBeDefined();
      expect(locked).toBeDefined();
      expect(
        storyRepo.find.mock.invocationCallOrder[findCalls.indexOf(initial!)],
      ).toBeLessThan(
        storyRepo.find.mock.invocationCallOrder[findCalls.indexOf(locked!)],
      );
    });
  });

  describe('releaseHolds', () => {
    it('releases only matching held stories by id and claim token', async () => {
      const matching = makeStory({
        id: 'matching',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
      });
      const otherToken = makeStory({
        id: 'other-token',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: 'claim-2',
        heldAt: new Date(NOW.getTime() - HOUR_MS),
      });
      const otherStatus = makeStory({
        id: 'other-status',
        status: 'approved',
        heldByClaimId: TOKEN,
      });
      const notListed = makeStory({
        id: 'not-listed',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
      });
      storyRepo.rows.push(matching, otherToken, otherStatus, notListed);

      await service.releaseHolds(
        {
          storyIds: ['matching', 'other-token', 'other-status'],
          holdToken: TOKEN,
        },
        NOW,
      );

      expect(matching.status).toBe('approved');
      expect(matching.heldBySlotId).toBeNull();
      expect(matching.heldByClaimId).toBeNull();
      expect(matching.heldAt).toBeNull();
      expect(matching.parkedReason).toBeNull();
      expect(matching.updatedAt.getTime()).toBe(NOW.getTime());
      expect(matching.gatedVersion).toBe(1);
      expect(otherToken.status).toBe('held');
      expect(otherToken.heldByClaimId).toBe('claim-2');
      expect(otherStatus.status).toBe('approved');
      expect(notListed.status).toBe('held');
      expect(em.transactional).toHaveBeenCalledTimes(1);
      expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
        {
          id: { $in: ['matching', 'other-token', 'other-status'] },
          status: 'held',
          heldByClaimId: TOKEN,
        },
        {
          status: 'approved',
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          parkedReason: null,
          updatedAt: NOW,
        },
      );
    });

    it('is an idempotent no-op for an empty id list without opening a transaction', async () => {
      const held = makeStory({
        id: 'held',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
      });
      storyRepo.rows.push(held);

      await service.releaseHolds({ storyIds: [], holdToken: TOKEN }, NOW);

      expect(em.transactional).not.toHaveBeenCalled();
      expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
      expect(held.status).toBe('held');
    });

    it('resolves without error when no requested story is held by the token', async () => {
      const other = makeStory({
        id: 'other',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: 'different',
      });
      storyRepo.rows.push(other);

      await expect(
        service.releaseHolds(
          { storyIds: ['missing', 'other'], holdToken: TOKEN },
          NOW,
        ),
      ).resolves.toBeUndefined();

      expect(other.status).toBe('held');
      expect(other.heldByClaimId).toBe('different');
      expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
    });
  });

  describe('commitAired', () => {
    it('uses the caller EntityManager and marks held stories aired with cooldown and reporterPiece', async () => {
      const injectedTransactional = em.transactional;
      const first = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
        gatedVersion: 2,
        materialVersion: 2,
      });
      const second = makeStory({
        id: 'story-2',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
      });
      storyRepo.rows.push(first, second);
      const callerEm: FakeEm = {
        transactional: jest.fn<
          Promise<unknown>,
          [(tx: unknown) => Promise<unknown>]
        >(),
        getRepository: jest.fn<unknown, [unknown]>((schema: unknown) => {
          if (schema === StorySchema) return storyRepo;
          throw new Error('unexpected schema');
        }),
      };
      const input: CommitAiredInput = {
        channelId: 'channel-1',
        segmentId: 'segment-1',
        holdToken: TOKEN,
        stories: [
          { storyId: 'story-1', reporterPiece: true },
          { storyId: 'story-2', reporterPiece: false },
        ],
      };

      await service.commitAired(
        input,
        callerEm as unknown as EntityManager,
        NOW,
      );

      expect(injectedTransactional).not.toHaveBeenCalled();
      expect(callerEm.transactional).not.toHaveBeenCalled();
      expect(callerEm.getRepository).toHaveBeenCalledWith(StorySchema);
      const cooldown = new Date(NOW.getTime() + STORY_COOLDOWN_HOURS * HOUR_MS);
      for (const story of [first, second]) {
        expect(story.status).toBe('aired');
        expect(story.airedAt?.getTime()).toBe(NOW.getTime());
        expect(story.airedSegmentId).toBe('segment-1');
        expect(story.cooldownUntil?.getTime()).toBe(cooldown.getTime());
        expect(story.heldBySlotId).toBeNull();
        expect(story.heldByClaimId).toBeNull();
        expect(story.heldAt).toBeNull();
        expect(story.updatedAt.getTime()).toBe(NOW.getTime());
      }
      expect(first.reporterPiece).toBe(true);
      expect(second.reporterPiece).toBe(false);
      expect(first.gatedVersion).toBe(2);
      expect(first.materialVersion).toBe(2);
      expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
        {
          id: 'story-1',
          channelId: 'channel-1',
          status: 'held',
          heldByClaimId: TOKEN,
        },
        {
          status: 'aired',
          airedAt: NOW,
          airedSegmentId: 'segment-1',
          cooldownUntil: cooldown,
          reporterPiece: true,
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: NOW,
        },
      );
    });

    it.each([
      ['missing', undefined, 'missing'],
      ['wrong status', 'approved', 'approved'],
      ['wrong token', 'held', 'wrong-token'],
      ['wrong channel', 'held', 'wrong-channel'],
    ])(
      'fails the whole call for %s without updating anything',
      async (_label, status, variant) => {
        const held = makeStory({
          id: 'story-1',
          channelId: variant === 'wrong-channel' ? 'channel-2' : 'channel-1',
          status: (status as StoryStatus | undefined) ?? 'held',
          heldBySlotId: 'slot-1',
          heldByClaimId: variant === 'wrong-token' ? 'other-token' : TOKEN,
        });
        if (variant !== 'missing') storyRepo.rows.push(held);
        const callerEm: FakeEm = {
          transactional: jest.fn<
            Promise<unknown>,
            [(tx: unknown) => Promise<unknown>]
          >(),
          getRepository: jest.fn<unknown, [unknown]>(() => storyRepo),
        };

        await expect(
          service.commitAired(
            {
              channelId: 'channel-1',
              segmentId: 'seg',
              holdToken: TOKEN,
              stories: [{ storyId: 'story-1', reporterPiece: false }],
            },
            callerEm as unknown as EntityManager,
            NOW,
          ),
        ).rejects.toBeInstanceOf(StoryHoldConflictError);
        expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
        expect(held.status).toBe((status as StoryStatus | undefined) ?? 'held');
      },
    );

    it('fails the whole call for duplicate story ids without updating anything', async () => {
      const held = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
      });
      storyRepo.rows.push(held);
      const callerEm: FakeEm = {
        transactional: jest.fn<
          Promise<unknown>,
          [(tx: unknown) => Promise<unknown>]
        >(),
        getRepository: jest.fn<unknown, [unknown]>(() => storyRepo),
      };

      await expect(
        service.commitAired(
          {
            channelId: 'channel-1',
            segmentId: 'seg',
            holdToken: TOKEN,
            stories: [
              { storyId: 'story-1', reporterPiece: false },
              { storyId: 'story-1', reporterPiece: true },
            ],
          },
          callerEm as unknown as EntityManager,
          NOW,
        ),
      ).rejects.toBeInstanceOf(StoryHoldConflictError);
      expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
      expect(held.status).toBe('held');
    });

    it('throws a typed conflict if a conditional update loses a race', async () => {
      const held = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
      });
      storyRepo.rows.push(held);
      const callerEm: FakeEm = {
        transactional: jest.fn<
          Promise<unknown>,
          [(tx: unknown) => Promise<unknown>]
        >(),
        getRepository: jest.fn<unknown, [unknown]>(() => storyRepo),
      };
      storyRepo.nativeUpdate.mockImplementationOnce(() => Promise.resolve(0));

      await expect(
        service.commitAired(
          {
            channelId: 'channel-1',
            segmentId: 'seg',
            holdToken: TOKEN,
            stories: [{ storyId: 'story-1', reporterPiece: false }],
          },
          callerEm as unknown as EntityManager,
          NOW,
        ),
      ).rejects.toBeInstanceOf(StoryHoldConflictError);
      expect(held.status).toBe('held');
    });

    it('is a no-op for an empty story list', async () => {
      const callerEm: FakeEm = {
        transactional: jest.fn<
          Promise<unknown>,
          [(tx: unknown) => Promise<unknown>]
        >(),
        getRepository: jest.fn<unknown, [unknown]>(),
      };

      await service.commitAired(
        {
          channelId: 'channel-1',
          segmentId: 'seg',
          holdToken: TOKEN,
          stories: [],
        },
        callerEm as unknown as EntityManager,
        NOW,
      );

      expect(callerEm.getRepository).not.toHaveBeenCalled();
    });
  });

  describe('parkAfterScriptRejection', () => {
    it('increments an approved story below two rejections and leaves it approved', async () => {
      const story = makeStory({
        id: 'story-1',
        status: 'approved',
        scriptRejectionCount: 0,
        gatedVersion: 1,
      });
      storyRepo.rows.push(story);

      await service.parkAfterScriptRejection(['story-1'], undefined, NOW);

      expect(story.status).toBe('approved');
      expect(story.scriptRejectionCount).toBe(1);
      expect(story.parkedReason).toBeNull();
      expect(story.heldBySlotId).toBeNull();
      expect(story.heldByClaimId).toBeNull();
      expect(story.heldAt).toBeNull();
      expect(story.gatedVersion).toBe(1);
      expect(story.updatedAt.getTime()).toBe(NOW.getTime());
      expect(em.transactional).toHaveBeenCalledTimes(1);
    });

    it('parks an approved story on the second rejection as writer_rejected without changing gatedVersion', async () => {
      const story = makeStory({
        id: 'story-1',
        status: 'approved',
        scriptRejectionCount: 1,
        gatedVersion: 1,
      });
      storyRepo.rows.push(story);

      await service.parkAfterScriptRejection(['story-1'], undefined, NOW);

      expect(story.status).toBe('parked');
      expect(story.parkedReason).toBe('writer_rejected');
      expect(story.scriptRejectionCount).toBe(2);
      expect(story.gatedVersion).toBe(1);
      expect(story.materialVersion).toBe(1);
      expect(story.heldBySlotId).toBeNull();
      expect(story.heldByClaimId).toBeNull();
      expect(story.heldAt).toBeNull();
      expect(story.updatedAt.getTime()).toBe(NOW.getTime());
      expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
        {
          id: 'story-1',
          status: 'approved',
          scriptRejectionCount: 1,
        },
        {
          status: 'parked',
          parkedReason: 'writer_rejected',
          scriptRejectionCount: 2,
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: NOW,
        },
      );
    });

    it('releases a held story matching the token below two rejections', async () => {
      const story = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
        scriptRejectionCount: 0,
        gatedVersion: 1,
      });
      storyRepo.rows.push(story);

      await service.parkAfterScriptRejection(['story-1'], TOKEN, NOW);

      expect(story.status).toBe('approved');
      expect(story.scriptRejectionCount).toBe(1);
      expect(story.heldBySlotId).toBeNull();
      expect(story.heldByClaimId).toBeNull();
      expect(story.heldAt).toBeNull();
      expect(story.gatedVersion).toBe(1);
      expect(story.updatedAt.getTime()).toBe(NOW.getTime());
      expect(storyRepo.nativeUpdate).toHaveBeenCalledWith(
        {
          id: 'story-1',
          status: 'held',
          heldByClaimId: TOKEN,
          scriptRejectionCount: 0,
        },
        {
          status: 'approved',
          parkedReason: null,
          scriptRejectionCount: 1,
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: NOW,
        },
      );
    });

    it('parks a held story matching the token on the second rejection', async () => {
      const story = makeStory({
        id: 'story-1',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        heldAt: new Date(NOW.getTime() - HOUR_MS),
        scriptRejectionCount: 1,
        gatedVersion: 1,
      });
      storyRepo.rows.push(story);

      await service.parkAfterScriptRejection(['story-1'], TOKEN, NOW);

      expect(story.status).toBe('parked');
      expect(story.parkedReason).toBe('writer_rejected');
      expect(story.scriptRejectionCount).toBe(2);
      expect(story.gatedVersion).toBe(1);
      expect(story.heldBySlotId).toBeNull();
      expect(story.heldByClaimId).toBeNull();
      expect(story.heldAt).toBeNull();
    });

    it('does not mutate held stories with a wrong or missing token', async () => {
      const wrongToken = makeStory({
        id: 'wrong-token',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: 'other-token',
        scriptRejectionCount: 0,
        gatedVersion: 1,
      });
      const noToken = makeStory({
        id: 'no-token',
        status: 'held',
        heldBySlotId: 'slot-1',
        heldByClaimId: TOKEN,
        scriptRejectionCount: 0,
        gatedVersion: 1,
      });
      storyRepo.rows.push(wrongToken, noToken);

      await service.parkAfterScriptRejection(['wrong-token'], TOKEN, NOW);
      expect(wrongToken.status).toBe('held');
      expect(wrongToken.scriptRejectionCount).toBe(0);
      expect(wrongToken.heldByClaimId).toBe('other-token');

      await service.parkAfterScriptRejection(['no-token'], undefined, NOW);
      expect(noToken.status).toBe('held');
      expect(noToken.scriptRejectionCount).toBe(0);
      expect(noToken.heldByClaimId).toBe(TOKEN);
    });

    it('ignores non-approved non-held stories and unknown ids, and increments duplicate ids once', async () => {
      const open = makeStory({
        id: 'open',
        status: 'open',
        gatedVersion: 0,
        scriptRejectionCount: 0,
      });
      const parked = makeStory({
        id: 'parked',
        status: 'parked',
        parkedReason: 'gate_failed',
        scriptRejectionCount: 0,
        gatedVersion: 0,
      });
      const aired = makeStory({
        id: 'aired',
        status: 'aired',
        airedAt: new Date(NOW.getTime() - HOUR_MS),
        scriptRejectionCount: 0,
      });
      const duplicate = makeStory({
        id: 'dupe',
        status: 'approved',
        scriptRejectionCount: 0,
      });
      storyRepo.rows.push(open, parked, aired, duplicate);

      await expect(
        service.parkAfterScriptRejection(
          ['open', 'parked', 'aired', 'missing', 'dupe', 'dupe'],
          TOKEN,
          NOW,
        ),
      ).resolves.toBeUndefined();

      expect(open.status).toBe('open');
      expect(open.scriptRejectionCount).toBe(0);
      expect(parked.status).toBe('parked');
      expect(parked.parkedReason).toBe('gate_failed');
      expect(parked.scriptRejectionCount).toBe(0);
      expect(aired.status).toBe('aired');
      expect(aired.scriptRejectionCount).toBe(0);
      expect(duplicate.status).toBe('approved');
      expect(duplicate.scriptRejectionCount).toBe(1);
    });

    it('is a no-op for an empty id list', async () => {
      await service.parkAfterScriptRejection([], TOKEN, NOW);

      expect(em.transactional).not.toHaveBeenCalled();
      expect(storyRepo.find).not.toHaveBeenCalled();
    });
  });
});
