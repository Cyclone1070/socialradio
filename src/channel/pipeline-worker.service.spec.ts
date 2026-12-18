import { ConfigService } from '@nestjs/config';
import type { EntityManager } from '@mikro-orm/postgresql';
import { RequestContext } from '@mikro-orm/core';
import {
  PipelineWorkerService,
  STORY_PREP_CLAIM_RENEW_MS,
  STORY_PREP_CLAIM_STALE_MS,
  STORY_PREP_RETRY_BASE_SECONDS,
} from './pipeline-worker.service';
import { LineupService } from './lineup.service';
import { ContentContract } from '../content/content.contract';
import { ContentSource } from '../content/types/source.types';
import { StoryContract } from '../story/story.contract';
import type { PrepareStoriesInput } from '../story/story.contract';
import { StoryGateOutageError } from '../story/story-gate.service';
import {
  StoryClaimLostError,
  StoryClaimOwnershipGuard,
} from '../story/story-claim.guard';
import { Channel } from './entities/channel.entity';
import { Slot } from './entities/slot.entity';
import { SlotSource } from './entities/slot-source.entity';
import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
} from '../infrastructure/database/schemas/channel.schema';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CREATED_AT = new Date('2026-12-01T00:00:00.000Z');
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Where = Record<string, unknown>;
type FindOptions = {
  orderBy?: Record<string, 'asc' | 'desc'>;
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
    if ('$and' in condition) {
      const list = condition.$and;
      return Array.isArray(list) && list.every((entry) => isRecord(entry));
    }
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
    if ('$gte' in condition) {
      const left = comparable(value);
      const right = comparable(condition.$gte);
      return left !== null && right !== null && left >= right;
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
  return Object.entries(where).every(([key, condition]) => {
    if (key === '$and') {
      return (
        Array.isArray(condition) &&
        condition.every((entry) => isRecord(entry) && matchesWhere(row, entry))
      );
    }
    if (key === '$or') {
      return (
        Array.isArray(condition) &&
        condition.some((entry) => isRecord(entry) && matchesWhere(row, entry))
      );
    }
    return matchesCondition(fieldOf(row, key), condition);
  });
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
  count: jest.Mock<Promise<number>, [Where?]>;

  constructor(public rows: T[]) {
    this.find = jest.fn((where, options) =>
      Promise.resolve(this.findRows(where, options)),
    );
    this.nativeUpdate = jest.fn((where, data) =>
      Promise.resolve(this.updateRows(where, data)),
    );
    this.count = jest.fn((where) =>
      Promise.resolve(
        this.rows.filter((row) => matchesWhere(row, where)).length,
      ),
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
    return matches;
  }

  private updateRows(where: Where, data: Record<string, unknown>): number {
    const matches = this.rows.filter((row) => matchesWhere(row, where));
    for (const row of matches) {
      Object.assign(row, data);
    }
    return matches.length;
  }
}

function createFakeEm() {
  const channels = new FakeRepo<Channel>([]);
  const slots = new FakeRepo<Slot>([]);
  const slotSources = new FakeRepo<SlotSource>([]);
  const em: {
    name: string;
    getRepository: jest.Mock;
    fork: jest.Mock;
  } = {
    name: 'default',
    getRepository: jest.fn((schema: unknown) => {
      if (schema === ChannelSchema) return channels;
      if (schema === SlotSchema) return slots;
      if (schema === SlotSourceSchema) return slotSources;
      throw new Error('unexpected schema');
    }),
    fork: jest.fn(),
  };
  em.fork.mockImplementation(() => em);
  return { em, channels, slots, slotSources };
}

function source(
  kind: ContentSource['kind'],
  id: string,
  overrides: Partial<ContentSource> = {},
): ContentSource {
  return {
    kind,
    id,
    name: id,
    url: `https://example.com/${kind}/${id}`,
    lastCollectedAt: null,
    cooldownUntil: null,
    claimStartedAt: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

interface ChannelFixture {
  id: string;
  loopOrder?: number[] | null;
  storyClaimId?: string | null;
  storyClaimedAt?: Date | null;
  storyRetryAt?: Date | null;
}

function makeChannel(fixture: ChannelFixture): Channel {
  const channel = new Channel(
    'Station ' + fixture.id,
    'public',
    'owner-1',
    fixture.id,
    CREATED_AT,
  );
  channel.loopOrder = fixture.loopOrder === undefined ? [1] : fixture.loopOrder;
  channel.storyClaimId = fixture.storyClaimId ?? null;
  channel.storyClaimedAt = fixture.storyClaimedAt ?? null;
  channel.storyRetryAt = fixture.storyRetryAt ?? null;
  return channel;
}

function makeSlot(channelId: string, id: string, position = 1): Slot {
  return new Slot(
    'call_in',
    position,
    900,
    channelId,
    id,
    CREATED_AT,
    CREATED_AT,
  );
}

function makeSlotSource(
  slotId: string,
  kind: ContentSource['kind'],
  sourceId: string,
  id: string,
): SlotSource {
  return new SlotSource(slotId, kind, sourceId, id);
}

function seedChannelLineup(
  fake: ReturnType<typeof createFakeEm>,
  channelId: string,
  refs: Array<{ kind: ContentSource['kind']; id: string }>,
): void {
  const slot = makeSlot(channelId, 'slot-' + channelId);
  fake.slots.rows.push(slot);
  refs.forEach((ref, index) => {
    fake.slotSources.rows.push(
      makeSlotSource(
        slot.id,
        ref.kind,
        ref.id,
        'slot-source-' + channelId + '-' + index,
      ),
    );
  });
}

describe('PipelineWorkerService', () => {
  let service: PipelineWorkerService;
  let fake: ReturnType<typeof createFakeEm>;
  const lineup = { listAttachedSources: jest.fn() };
  const content = {
    listSources: jest.fn(),
    ensureCollected: jest.fn(),
  };
  const story = {
    sweep: jest.fn(),
    prepareStories: jest.fn(),
  };
  const config = { get: jest.fn() };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();
    lineup.listAttachedSources.mockResolvedValue([]);
    content.listSources.mockResolvedValue([]);
    content.ensureCollected.mockResolvedValue(undefined);
    story.sweep.mockResolvedValue(undefined);
    story.prepareStories.mockResolvedValue(undefined);
    config.get.mockImplementation((key: string) => {
      if (key === 'PIPELINE_SWEEP_MS') return '15000';
      if (key === 'RSS_REFRESH_MINUTES') return '15';
      return null;
    });
    fake = createFakeEm();
    service = new PipelineWorkerService(
      lineup as unknown as LineupService,
      content as unknown as ContentContract,
      story as unknown as StoryContract,
      config as unknown as ConfigService,
      fake.em as unknown as EntityManager,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs background sweep work inside a MikroORM request context', async () => {
    let sawContext = false;
    content.listSources.mockImplementation(() => {
      sawContext = RequestContext.currentRequestContext() !== undefined;
      return Promise.resolve([]);
    });

    await service.sweep();

    expect(sawContext).toBe(true);
  });

  it('collects Reddit sources that are new, due after cooldown, or past the raw window', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'new' },
      { kind: 'reddit', id: 'cooldown-passed' },
      { kind: 'reddit', id: 'stale' },
      { kind: 'reddit', id: 'fresh' },
      { kind: 'reddit', id: 'cooling' },
    ]);
    content.listSources.mockResolvedValue([
      source('reddit', 'new'),
      source('reddit', 'cooldown-passed', {
        lastCollectedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
        cooldownUntil: new Date(NOW.getTime() - HOUR_MS),
      }),
      source('reddit', 'stale', {
        lastCollectedAt: new Date(NOW.getTime() - 8 * DAY_MS),
      }),
      source('reddit', 'fresh', {
        lastCollectedAt: new Date(NOW.getTime() - HOUR_MS),
      }),
      source('reddit', 'cooling', {
        lastCollectedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        cooldownUntil: new Date(NOW.getTime() + HOUR_MS),
      }),
      source('reddit', 'unattached'),
    ]);

    await service.sweep();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'reddit', id: 'new' }],
      [{ kind: 'reddit', id: 'cooldown-passed' }],
      [{ kind: 'reddit', id: 'stale' }],
    ]);
    expect(content.ensureCollected).toHaveBeenCalledTimes(3);
    expect(lineup.listAttachedSources).toHaveBeenCalledTimes(1);
    expect(content.listSources).toHaveBeenCalledTimes(1);
  });

  it('collects RSS feeds that are new, due again, or out of cooldown', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'rss', id: 'new' },
      { kind: 'rss', id: 'due' },
      { kind: 'rss', id: 'cooldown-passed' },
      { kind: 'rss', id: 'fresh' },
      { kind: 'rss', id: 'cooling' },
    ]);
    content.listSources.mockResolvedValue([
      source('rss', 'new'),
      source('rss', 'due', {
        lastCollectedAt: new Date(NOW.getTime() - 20 * 60 * 1000),
      }),
      source('rss', 'cooldown-passed', {
        lastCollectedAt: new Date(NOW.getTime() - 5 * 60 * 1000),
        cooldownUntil: new Date(NOW.getTime() - 60 * 1000),
      }),
      source('rss', 'fresh', {
        lastCollectedAt: new Date(NOW.getTime() - 10 * 60 * 1000),
      }),
      source('rss', 'cooling', {
        cooldownUntil: new Date(NOW.getTime() + 60 * 1000),
      }),
    ]);

    await service.sweep();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'rss', id: 'new' }],
      [{ kind: 'rss', id: 'due' }],
      [{ kind: 'rss', id: 'cooldown-passed' }],
    ]);
  });

  it('skips a ref whose source no longer exists', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'gone' },
    ]);
    content.listSources.mockResolvedValue([]);

    await service.sweep();

    expect(content.ensureCollected).not.toHaveBeenCalled();
  });

  it('continues with other sources when triggering one collection fails', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'broken' },
      { kind: 'reddit', id: 'healthy' },
    ]);
    content.listSources.mockResolvedValue([
      source('reddit', 'broken'),
      source('reddit', 'healthy'),
    ]);
    content.ensureCollected.mockRejectedValueOnce(new Error('queue down'));

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'reddit', id: 'broken' }],
      [{ kind: 'reddit', id: 'healthy' }],
    ]);
  });

  it('does not overlap a second sweep while the first is still running', async () => {
    let releaseSources: (sources: ContentSource[]) => void = () => undefined;
    content.listSources.mockReturnValueOnce(
      new Promise<ContentSource[]>((resolve) => {
        releaseSources = resolve;
      }),
    );
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'sub-1' },
    ]);

    const first = service.sweep();
    await service.sweep();
    expect(content.listSources).toHaveBeenCalledTimes(1);
    expect(story.sweep).not.toHaveBeenCalled();

    releaseSources([source('reddit', 'sub-1')]);
    await first;
    expect(content.ensureCollected).toHaveBeenCalledWith({
      kind: 'reddit',
      id: 'sub-1',
    });
    expect(story.sweep).toHaveBeenCalledTimes(1);
  });

  it('runs a sweep at startup and every interval until shutdown', () => {
    const sweep = jest.spyOn(service, 'sweep').mockResolvedValue(undefined);

    service.onApplicationBootstrap();
    expect(sweep).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(15000);
    expect(sweep).toHaveBeenCalledTimes(2);

    service.onApplicationShutdown();
    jest.advanceTimersByTime(30000);
    expect(sweep).toHaveBeenCalledTimes(2);
  });

  it('collects, then sweeps story state, then prepares line-up channels in order', async () => {
    const events: string[] = [];
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'sub-1' },
    ]);
    content.listSources.mockResolvedValue([source('reddit', 'sub-1')]);
    content.ensureCollected.mockImplementation(() => {
      events.push('collect');
      return Promise.resolve(undefined);
    });
    story.sweep.mockImplementation(() => {
      events.push('story-sweep');
      return Promise.resolve(undefined);
    });
    story.prepareStories.mockImplementation(() => {
      events.push('prepare');
      return Promise.resolve(undefined);
    });
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);

    await service.sweep();

    expect(events).toEqual(['collect', 'story-sweep', 'prepare']);
    expect(story.sweep).toHaveBeenCalledTimes(1);
    expect(story.sweep).toHaveBeenCalledWith(NOW);
    expect(story.prepareStories).toHaveBeenCalledWith({
      channelId: 'channel-1',
      sources: [{ kind: 'reddit', id: 'sub-1' }],
      claimGuard: expect.any(
        StoryClaimOwnershipGuard,
      ) as StoryClaimOwnershipGuard,
    });
    expect(channel.storyRetryAt).toBeNull();
    expect(channel.storyClaimId).toBeNull();
    expect(channel.storyClaimedAt).toBeNull();
  });

  it('skips channels whose story retry is not yet due', async () => {
    const futureRetry = new Date(NOW.getTime() + 60_000);
    const channel = makeChannel({
      id: 'channel-1',
      storyRetryAt: futureRetry,
    });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);

    await service.sweep();

    expect(story.sweep).toHaveBeenCalledTimes(1);
    expect(story.prepareStories).not.toHaveBeenCalled();
    expect(fake.channels.nativeUpdate).not.toHaveBeenCalled();
    expect(channel.storyRetryAt).toEqual(futureRetry);
  });

  it('skips preparation when another worker holds a fresh story claim', async () => {
    const claimedAt = new Date(NOW.getTime() - 60_000);
    const channel = makeChannel({
      id: 'channel-1',
      storyClaimId: 'other-token',
      storyClaimedAt: claimedAt,
    });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);

    await service.sweep();

    expect(story.prepareStories).not.toHaveBeenCalled();
    expect(channel.storyClaimId).toBe('other-token');
    expect(channel.storyClaimedAt).toEqual(claimedAt);
  });

  it('takes over a stale story claim with a UUID token and releases it when its token matches', async () => {
    const channel = makeChannel({
      id: 'channel-1',
      storyClaimId: 'old-token',
      storyClaimedAt: new Date(NOW.getTime() - STORY_PREP_CLAIM_STALE_MS - 1),
    });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    let claimTokenDuringPrep: string | null = null;
    let claimTimeDuringPrep: Date | null = null;
    story.prepareStories.mockImplementation(() => {
      claimTokenDuringPrep = channel.storyClaimId;
      claimTimeDuringPrep = channel.storyClaimedAt;
      return Promise.resolve(undefined);
    });

    await service.sweep();

    expect(story.prepareStories).toHaveBeenCalledTimes(1);
    expect(claimTokenDuringPrep).toMatch(UUID_PATTERN);
    expect(claimTokenDuringPrep).not.toBe('old-token');
    expect(claimTimeDuringPrep).toEqual(NOW);
    expect(channel.storyClaimId).toBeNull();
    expect(channel.storyClaimedAt).toBeNull();
  });

  it('does not release a claim another worker took over during preparation', async () => {
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    const stolenAt = new Date(NOW.getTime() + 1000);
    story.prepareStories.mockImplementation(() => {
      channel.storyClaimId = 'new-owner-token';
      channel.storyClaimedAt = stolenAt;
      return Promise.resolve(undefined);
    });

    await service.sweep();

    expect(channel.storyClaimId).toBe('new-owner-token');
    expect(channel.storyClaimedAt).toEqual(stolenAt);
  });

  it('stops before preparation when the claim is lost while loading channel sources', async () => {
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    let finishSlots!: (slots: Slot[]) => void;
    let slotsStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      slotsStarted = resolve;
    });
    fake.slots.find.mockImplementationOnce(() => {
      slotsStarted();
      return new Promise<Slot[]>((resolve) => {
        finishSlots = resolve;
      });
    });
    const stolenAt = new Date(NOW.getTime() + 1000);
    const newRetry = new Date(NOW.getTime() + 300_000);

    const sweeping = service.sweep();
    await started;
    channel.storyClaimId = 'new-owner-token';
    channel.storyClaimedAt = stolenAt;
    channel.storyRetryAt = newRetry;
    finishSlots([]);
    await sweeping;

    expect(story.prepareStories).not.toHaveBeenCalled();
    expect(channel.storyClaimId).toBe('new-owner-token');
    expect(channel.storyClaimedAt).toEqual(stolenAt);
    expect(channel.storyRetryAt).toEqual(newRetry);
  });

  it('marks the guard lost when renewal loses ownership and aborts in-flight preparation', async () => {
    type GuardedPrepareInput = PrepareStoriesInput & {
      claimGuard?: StoryClaimOwnershipGuard;
    };
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    let capturedGuard: StoryClaimOwnershipGuard | undefined;
    let finishPrep!: () => void;
    let prepStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      prepStarted = resolve;
    });
    story.prepareStories.mockImplementation((input: GuardedPrepareInput) => {
      capturedGuard = input.claimGuard;
      prepStarted();
      return new Promise<void>((resolve) => {
        finishPrep = resolve;
      });
    });

    const sweeping = service.sweep();
    await started;
    if (capturedGuard === undefined) {
      finishPrep();
      await sweeping;
      throw new Error('prepareStories did not receive a claim guard');
    }
    const guard = capturedGuard;

    await jest.advanceTimersByTimeAsync(STORY_PREP_CLAIM_RENEW_MS);
    expect(channel.storyClaimedAt).toEqual(
      new Date(NOW.getTime() + STORY_PREP_CLAIM_RENEW_MS),
    );
    expect(guard.isLost).toBe(false);
    await expect(guard.assertHeld()).resolves.toBeUndefined();

    const stolenAt = new Date(NOW.getTime() + STORY_PREP_CLAIM_RENEW_MS + 1000);
    const newRetry = new Date(NOW.getTime() + 500_000);
    channel.storyClaimId = 'new-owner-token';
    channel.storyClaimedAt = stolenAt;
    channel.storyRetryAt = newRetry;
    await jest.advanceTimersByTimeAsync(STORY_PREP_CLAIM_RENEW_MS);
    await Promise.resolve();
    await Promise.resolve();

    expect(guard.isLost).toBe(true);
    await expect(guard.assertHeld()).rejects.toBeInstanceOf(
      StoryClaimLostError,
    );

    finishPrep();
    await sweeping;

    expect(channel.storyClaimId).toBe('new-owner-token');
    expect(channel.storyClaimedAt).toEqual(stolenAt);
    expect(channel.storyRetryAt).toEqual(newRetry);
  });

  it('releases conditionally without a retry mark when preparation reports a lost claim', async () => {
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    story.prepareStories.mockRejectedValue(new StoryClaimLostError());

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(channel.storyRetryAt).toBeNull();
    expect(channel.storyClaimId).toBeNull();
    expect(channel.storyClaimedAt).toBeNull();
  });

  it('keeps a new owner claim and retry mark when preparation reports a lost claim', async () => {
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    const stolenAt = new Date(NOW.getTime() + 1000);
    const newRetry = new Date(NOW.getTime() + 500_000);
    story.prepareStories.mockImplementation(() => {
      channel.storyClaimId = 'new-owner-token';
      channel.storyClaimedAt = stolenAt;
      channel.storyRetryAt = newRetry;
      return Promise.reject(new StoryClaimLostError());
    });

    await service.sweep();

    expect(channel.storyClaimId).toBe('new-owner-token');
    expect(channel.storyClaimedAt).toEqual(stolenAt);
    expect(channel.storyRetryAt).toEqual(newRetry);
  });

  it('loads each channel deduplicated, sorted sources across its slots', async () => {
    fake.channels.rows.push(makeChannel({ id: 'channel-1' }));
    const firstSlot = makeSlot('channel-1', 'slot-1', 1);
    const secondSlot = makeSlot('channel-1', 'slot-2', 2);
    fake.slots.rows.push(firstSlot, secondSlot);
    fake.slotSources.rows.push(
      makeSlotSource('slot-1', 'reddit', 'sub-b', 'ss-1'),
      makeSlotSource('slot-1', 'rss', 'feed-a', 'ss-2'),
      makeSlotSource('slot-2', 'reddit', 'sub-a', 'ss-3'),
      makeSlotSource('slot-2', 'reddit', 'sub-b', 'ss-4'),
      makeSlotSource('slot-2', 'rss', 'feed-a', 'ss-5'),
    );

    await service.sweep();

    expect(story.prepareStories).toHaveBeenCalledTimes(1);
    expect(story.prepareStories).toHaveBeenCalledWith({
      channelId: 'channel-1',
      sources: [
        { kind: 'reddit', id: 'sub-a' },
        { kind: 'reddit', id: 'sub-b' },
        { kind: 'rss', id: 'feed-a' },
      ],
      claimGuard: expect.any(
        StoryClaimOwnershipGuard,
      ) as StoryClaimOwnershipGuard,
    });
  });

  it('clears a due retry mark and the claim after successful preparation', async () => {
    const channel = makeChannel({
      id: 'channel-1',
      storyRetryAt: new Date(NOW.getTime() - 1000),
    });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);

    await service.sweep();

    expect(story.prepareStories).toHaveBeenCalledTimes(1);
    expect(channel.storyRetryAt).toBeNull();
    expect(channel.storyClaimId).toBeNull();
    expect(channel.storyClaimedAt).toBeNull();
  });

  it('sets the gate outage retry delay and releases the claim on StoryGateOutageError', async () => {
    const channel = makeChannel({ id: 'channel-1' });
    fake.channels.rows.push(channel);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    story.prepareStories.mockRejectedValue(
      new StoryGateOutageError('gate provider unavailable', {
        retryAfterSeconds: 240,
        attempts: 2,
        storyId: 'story-1',
      }),
    );

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(channel.storyRetryAt).toEqual(new Date(NOW.getTime() + 240_000));
    expect(channel.storyClaimId).toBeNull();
    expect(channel.storyClaimedAt).toBeNull();
  });

  it('backs off on other preparation failures and continues with other channels', async () => {
    const first = makeChannel({ id: 'channel-1' });
    const second = makeChannel({ id: 'channel-2' });
    fake.channels.rows.push(first, second);
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);
    seedChannelLineup(fake, 'channel-2', [{ kind: 'reddit', id: 'sub-2' }]);
    story.prepareStories.mockImplementation((input: { channelId: string }) =>
      input.channelId === 'channel-1'
        ? Promise.reject(new Error('content unavailable'))
        : Promise.resolve(undefined),
    );

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(story.prepareStories).toHaveBeenCalledTimes(2);
    expect(first.storyRetryAt).toEqual(
      new Date(NOW.getTime() + STORY_PREP_RETRY_BASE_SECONDS * 1000),
    );
    expect(first.storyClaimId).toBeNull();
    expect(first.storyClaimedAt).toBeNull();
    expect(second.storyRetryAt).toBeNull();
    expect(second.storyClaimId).toBeNull();
    expect(second.storyClaimedAt).toBeNull();
  });

  it('isolates a story sweep failure and still prepares line-up channels', async () => {
    story.sweep.mockRejectedValue(new Error('cleanup failed'));
    fake.channels.rows.push(makeChannel({ id: 'channel-1' }));
    seedChannelLineup(fake, 'channel-1', [{ kind: 'reddit', id: 'sub-1' }]);

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(story.sweep).toHaveBeenCalledTimes(1);
    expect(story.prepareStories).toHaveBeenCalledTimes(1);
  });

  it('sweeps story state but skips preparation when no channel has a line-up', async () => {
    fake.channels.rows.push(
      makeChannel({ id: 'channel-no-lineup', loopOrder: null }),
    );

    await service.sweep();

    expect(story.sweep).toHaveBeenCalledTimes(1);
    expect(story.prepareStories).not.toHaveBeenCalled();
    expect(fake.channels.nativeUpdate).not.toHaveBeenCalled();
  });
});
