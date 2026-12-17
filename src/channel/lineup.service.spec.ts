import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import { LockMode } from '@mikro-orm/core';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Channel } from './entities/channel.entity';
import { Slot } from './entities/slot.entity';
import { SlotSource } from './entities/slot-source.entity';
import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { ContentContract } from '../content/content.contract';
import { LINEUP_RNG, LineupService, shuffleLoopOrder } from './lineup.service';

describe('LineupService', () => {
  let service: LineupService;
  let channelRepo: { findOne: jest.Mock };
  let slotRepo: { find: jest.Mock };
  let slotSourceRepo: { find: jest.Mock };
  let txChannelRepo: { findOne: jest.Mock };
  let txSlotRepo: { find: jest.Mock };
  let txSlotSourceRepo: { find: jest.Mock };
  let em: {
    transactional: jest.Mock;
    getRepository: jest.Mock;
    persist: jest.Mock;
    flush: jest.Mock;
    remove: jest.Mock;
  };
  let contentContract: {
    validateSources: jest.Mock;
    ensureCollected: jest.Mock;
  };
  let rng: jest.Mock;
  let persisted: unknown[];
  let slotSequence: number;

  const owner = { id: 'owner-1', role: 'user' };
  const admin = { id: 'admin-1', role: 'admin' };

  const makeChannel = (overrides: Record<string, unknown> = {}): Channel => {
    const channel = new Channel('Rock', 'public', 'owner-1', 'chan-1');
    Object.assign(channel, overrides);
    return channel;
  };

  const makeSlot = (
    id: string,
    kind: 'call_in' | 'news_roundup',
    position: number,
    durationSeconds = 900,
    overrides: {
      storyCount?: number;
      focus?: string | null;
      allowFieldReporter?: boolean;
      maxItemsPerSource?: number | null;
    } = {},
  ): Slot => {
    const slot = new Slot(kind, position, durationSeconds, 'chan-1', id);
    if (overrides.storyCount !== undefined) {
      slot.storyCount = overrides.storyCount;
    }
    if (overrides.focus !== undefined) slot.focus = overrides.focus;
    if (overrides.allowFieldReporter !== undefined) {
      slot.allowFieldReporter = overrides.allowFieldReporter;
    }
    if (overrides.maxItemsPerSource !== undefined) {
      slot.maxItemsPerSource = overrides.maxItemsPerSource;
    }
    return slot;
  };

  const callInInput = (overrides: Record<string, unknown> = {}) => ({
    kind: 'call_in' as const,
    durationSeconds: 900,
    sources: [{ kind: 'reddit' as const, id: 'sub-1' }],
    ...overrides,
  });

  const newsInput = (overrides: Record<string, unknown> = {}) => ({
    kind: 'news_roundup' as const,
    durationSeconds: 900,
    storyCount: 2,
    allowFieldReporter: true,
    maxItemsPerSource: 1,
    sources: [
      { kind: 'rss' as const, id: 'feed-1' },
      { kind: 'rss' as const, id: 'feed-2' },
    ],
    ...overrides,
  });

  beforeEach(async () => {
    channelRepo = { findOne: jest.fn() };
    slotRepo = { find: jest.fn().mockResolvedValue([]) };
    slotSourceRepo = { find: jest.fn().mockResolvedValue([]) };
    txChannelRepo = { findOne: jest.fn() };
    txSlotRepo = { find: jest.fn().mockResolvedValue([]) };
    txSlotSourceRepo = { find: jest.fn().mockResolvedValue([]) };
    persisted = [];
    slotSequence = 0;
    em = {
      transactional: jest.fn(<T>(cb: (tx: unknown) => Promise<T>) => cb(em)),
      getRepository: jest.fn((cls: unknown) => {
        if (cls === ChannelSchema) return txChannelRepo;
        if (cls === SlotSchema) return txSlotRepo;
        return txSlotSourceRepo;
      }),
      persist: jest.fn((entity: unknown) => {
        persisted.push(entity);
      }),
      flush: jest.fn(() => {
        for (const entity of persisted) {
          if (entity instanceof Slot && !entity.id) {
            slotSequence += 1;
            (entity as unknown as { id: string }).id = `slot-${slotSequence}`;
          }
        }
      }),
      remove: jest.fn(),
    };
    contentContract = {
      validateSources: jest.fn().mockResolvedValue(undefined),
      ensureCollected: jest.fn().mockResolvedValue(undefined),
    };
    rng = jest.fn().mockReturnValue(0);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LineupService,
        {
          provide: getRepositoryToken(ChannelSchema),
          useValue: channelRepo,
        },
        { provide: getRepositoryToken(SlotSchema), useValue: slotRepo },
        {
          provide: getRepositoryToken(SlotSourceSchema),
          useValue: slotSourceRepo,
        },
        { provide: EntityManager, useValue: em },
        { provide: ContentContract, useValue: contentContract },
        { provide: LINEUP_RNG, useValue: rng },
      ],
    }).compile();

    service = module.get<LineupService>(LineupService);
  });

  describe('getLineup', () => {
    it('reads ordered slots with settings and source refs for the owner', async () => {
      const channel = makeChannel({
        loopOrder: [2, 1],
        nextSlotPosition: 2,
      });
      const first = makeSlot('slot-1', 'call_in', 1);
      const second = makeSlot('slot-2', 'news_roundup', 2, 1200, {
        storyCount: 2,
        focus: 'local politics',
        allowFieldReporter: true,
        maxItemsPerSource: 1,
      });
      channelRepo.findOne.mockResolvedValue(channel);
      slotRepo.find.mockResolvedValue([first, second]);
      slotSourceRepo.find.mockResolvedValue([
        new SlotSource('slot-1', 'reddit', 'sub-1', 'ss-1'),
        new SlotSource('slot-2', 'rss', 'feed-b', 'ss-2'),
        new SlotSource('slot-2', 'rss', 'feed-a', 'ss-3'),
      ]);

      const result = await service.getLineup('chan-1', owner);

      expect(channelRepo.findOne).toHaveBeenCalledWith({ id: 'chan-1' });
      expect(slotRepo.find).toHaveBeenCalledWith(
        { channelId: 'chan-1' },
        { orderBy: { position: 'asc' } },
      );
      expect(slotSourceRepo.find).toHaveBeenCalledWith({
        slotId: { $in: ['slot-1', 'slot-2'] },
      });
      expect(result).toEqual({
        channelId: 'chan-1',
        slots: [
          {
            id: 'slot-1',
            position: 1,
            kind: 'call_in',
            durationSeconds: 900,
            storyCount: 1,
            focus: null,
            allowFieldReporter: false,
            maxItemsPerSource: null,
            sources: [{ kind: 'reddit', id: 'sub-1' }],
          },
          {
            id: 'slot-2',
            position: 2,
            kind: 'news_roundup',
            durationSeconds: 1200,
            storyCount: 2,
            focus: 'local politics',
            allowFieldReporter: true,
            maxItemsPerSource: 1,
            sources: [
              { kind: 'rss', id: 'feed-a' },
              { kind: 'rss', id: 'feed-b' },
            ],
          },
        ],
        loopOrder: [2, 1],
        nextSlotPosition: 2,
      });
    });

    it('allows an admin to read the line-up and returns an empty line-up', async () => {
      channelRepo.findOne.mockResolvedValue(
        makeChannel({ loopOrder: null, nextSlotPosition: 1 }),
      );

      await expect(service.getLineup('chan-1', admin)).resolves.toEqual({
        channelId: 'chan-1',
        slots: [],
        loopOrder: null,
        nextSlotPosition: 1,
      });
      expect(slotRepo.find).toHaveBeenCalled();
      expect(slotSourceRepo.find).not.toHaveBeenCalled();
    });

    it('rejects a non-owner and a missing channel', async () => {
      channelRepo.findOne.mockResolvedValue(makeChannel());
      await expect(
        service.getLineup('chan-1', { id: 'intruder', role: 'user' }),
      ).rejects.toThrow(ForbiddenException);

      channelRepo.findOne.mockResolvedValue(null);
      await expect(service.getLineup('missing', owner)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('replaceLineup', () => {
    it('locks the channel, validates sources, rewrites slots and shuffles the loop order', async () => {
      const oldSlot = makeSlot('old-slot', 'call_in', 1);
      const channel = makeChannel({
        loopOrder: null,
        nextSlotPosition: 1,
      });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([oldSlot]);
      rng.mockReturnValue(0);

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [callInInput(), newsInput({ focus: '  local politics  ' })] },
        owner,
      );

      expect(em.transactional).toHaveBeenCalledTimes(1);
      expect(txChannelRepo.findOne).toHaveBeenCalledWith(
        { id: 'chan-1' },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      expect(contentContract.validateSources).toHaveBeenNthCalledWith(
        1,
        'call_in',
        [{ kind: 'reddit', id: 'sub-1' }],
      );
      expect(contentContract.validateSources).toHaveBeenNthCalledWith(
        2,
        'news_roundup',
        [
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ],
      );
      expect(em.remove).toHaveBeenCalledWith([oldSlot]);

      const newSlots = persisted.filter(
        (entity): entity is Slot => entity instanceof Slot,
      );
      expect(newSlots).toHaveLength(2);
      expect(newSlots.map((slot) => slot.position)).toEqual([1, 2]);
      expect(newSlots.map((slot) => slot.kind)).toEqual([
        'call_in',
        'news_roundup',
      ]);
      expect(newSlots[1].storyCount).toBe(2);
      expect(newSlots[1].focus).toBe('local politics');
      expect(newSlots[1].allowFieldReporter).toBe(true);
      expect(newSlots[1].maxItemsPerSource).toBe(1);

      expect(channel.loopOrder).toEqual([2, 1]);
      expect(channel.nextSlotPosition).toBe(2);
      expect(result).toEqual({
        channelId: 'chan-1',
        slots: [
          {
            id: 'slot-1',
            position: 1,
            kind: 'call_in',
            durationSeconds: 900,
            storyCount: 1,
            focus: null,
            allowFieldReporter: false,
            maxItemsPerSource: null,
            sources: [{ kind: 'reddit', id: 'sub-1' }],
          },
          {
            id: 'slot-2',
            position: 2,
            kind: 'news_roundup',
            durationSeconds: 900,
            storyCount: 2,
            focus: 'local politics',
            allowFieldReporter: true,
            maxItemsPerSource: 1,
            sources: [
              { kind: 'rss', id: 'feed-1' },
              { kind: 'rss', id: 'feed-2' },
            ],
          },
        ],
        loopOrder: [2, 1],
        nextSlotPosition: 2,
      });
    });

    it('clears slots, loop order and cursor when saving an empty line-up', async () => {
      const oldSlot = makeSlot('old-slot', 'call_in', 1);
      const channel = makeChannel({ loopOrder: [1], nextSlotPosition: 1 });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([oldSlot]);

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [] },
        owner,
      );

      expect(em.remove).toHaveBeenCalledWith([oldSlot]);
      expect(contentContract.validateSources).not.toHaveBeenCalled();
      expect(persisted.filter((entity) => entity instanceof Slot)).toHaveLength(
        0,
      );
      expect(channel.loopOrder).toBeNull();
      expect(channel.nextSlotPosition).toBe(1);
      expect(result).toEqual({
        channelId: 'chan-1',
        slots: [],
        loopOrder: null,
        nextSlotPosition: 1,
      });
      expect(txChannelRepo.findOne).toHaveBeenCalledWith(
        { id: 'chan-1' },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
    });

    it('rejects invalid limits and call-in settings without rewriting the line-up', async () => {
      txChannelRepo.findOne.mockResolvedValue(makeChannel());
      const cases: Array<Record<string, unknown>> = [
        { slots: 'not-an-array' },
        { slots: [callInInput({ kind: 'ad' })] },
        { slots: [callInInput({ durationSeconds: 0 })] },
        { slots: [callInInput({ durationSeconds: 7201 })] },
        { slots: [callInInput({ durationSeconds: 90.5 })] },
        { slots: [newsInput({ storyCount: 0 })] },
        { slots: [newsInput({ storyCount: 6 })] },
        { slots: [callInInput({ storyCount: 2 })] },
        { slots: [callInInput({ allowFieldReporter: true })] },
        { slots: [newsInput({ maxItemsPerSource: 0 })] },
        { slots: [newsInput({ focus: 42 })] },
        { slots: [callInInput({ allowFieldReporter: 'true' })] },
      ];

      for (const input of cases) {
        await expect(
          service.replaceLineup('chan-1', input as never, owner),
        ).rejects.toThrow(BadRequestException);
      }

      expect(contentContract.validateSources).not.toHaveBeenCalled();
      expect(em.persist).not.toHaveBeenCalled();
      expect(em.remove).not.toHaveBeenCalled();
    });

    it('rejects empty, duplicate, wrong-kind and missing sources', async () => {
      txChannelRepo.findOne.mockResolvedValue(makeChannel());

      await expect(
        service.replaceLineup(
          'chan-1',
          { slots: [callInInput({ sources: [] })] },
          owner,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.replaceLineup(
          'chan-1',
          {
            slots: [
              callInInput({
                sources: [
                  { kind: 'reddit', id: 'sub-1' },
                  { kind: 'reddit', id: 'sub-1' },
                ],
              }),
            ],
          },
          owner,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.replaceLineup(
          'chan-1',
          {
            slots: [
              callInInput({
                sources: [{ kind: 'rss', id: 'feed-1' }],
              }),
            ],
          },
          owner,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.replaceLineup(
          'chan-1',
          {
            slots: [
              callInInput({
                sources: [{ kind: 'reddit', id: '   ' }],
              }),
            ],
          },
          owner,
        ),
      ).rejects.toThrow(BadRequestException);

      contentContract.validateSources.mockRejectedValueOnce(
        new BadRequestException('Unknown reddit source ids: sub-x'),
      );
      await expect(
        service.replaceLineup(
          'chan-1',
          {
            slots: [
              callInInput({
                sources: [{ kind: 'reddit', id: 'sub-x' }],
              }),
            ],
          },
          owner,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(em.persist).not.toHaveBeenCalled();
      expect(em.remove).not.toHaveBeenCalled();
    });

    it('collects only newly attached sources and does so after the line-up commits', async () => {
      const oldSlot = makeSlot('old-slot', 'call_in', 1);
      const channel = makeChannel({ loopOrder: [1], nextSlotPosition: 1 });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([oldSlot]);
      txSlotSourceRepo.find.mockResolvedValue([
        new SlotSource('old-slot', 'reddit', 'sub-1', 'ss-old'),
      ]);
      rng.mockReturnValue(0);

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [callInInput(), newsInput()] },
        owner,
      );

      expect(txSlotSourceRepo.find).toHaveBeenCalledWith({
        slotId: { $in: ['old-slot'] },
      });
      expect(contentContract.ensureCollected.mock.calls).toEqual([
        [{ kind: 'rss', id: 'feed-1' }],
        [{ kind: 'rss', id: 'feed-2' }],
      ]);
      expect(em.transactional.mock.invocationCallOrder[0]).toBeLessThan(
        contentContract.ensureCollected.mock.invocationCallOrder[0],
      );
      expect(result.slots).toHaveLength(2);
    });

    it('still saves the line-up when triggering collection fails', async () => {
      txChannelRepo.findOne.mockResolvedValue(makeChannel());
      contentContract.ensureCollected.mockRejectedValue(
        new Error('queue unavailable'),
      );

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [callInInput()] },
        owner,
      );

      expect(result.slots).toHaveLength(1);
      expect(contentContract.ensureCollected).toHaveBeenCalledWith({
        kind: 'reddit',
        id: 'sub-1',
      });
    });

    it('enforces ownership and channel existence before validating or writing', async () => {
      txChannelRepo.findOne.mockResolvedValueOnce(makeChannel());
      await expect(
        service.replaceLineup(
          'chan-1',
          { slots: [callInInput()] },
          { id: 'intruder', role: 'user' },
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(contentContract.validateSources).not.toHaveBeenCalled();
      expect(em.persist).not.toHaveBeenCalled();

      txChannelRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.replaceLineup('missing', { slots: [] }, owner),
      ).rejects.toThrow(NotFoundException);
    });

    it('lets an admin replace the line-up', async () => {
      const channel = makeChannel();
      txChannelRepo.findOne.mockResolvedValue(channel);

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [callInInput()] },
        admin,
      );

      expect(result.slots).toHaveLength(1);
      expect(channel.loopOrder).toEqual([1]);
      expect(channel.nextSlotPosition).toBe(1);
    });

    it('re-rolls a loop order whose kind sequence matches the previous loop', async () => {
      const oldSlots = [
        makeSlot('old-1', 'call_in', 1),
        makeSlot('old-2', 'news_roundup', 2),
      ];
      const channel = makeChannel({ loopOrder: [1, 2], nextSlotPosition: 1 });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue(oldSlots);
      // The first shuffle keeps [1, 2] (same kinds as the old loop); the second
      // shuffle flips to [2, 1].
      rng.mockReturnValueOnce(0.9).mockReturnValueOnce(0.1);

      const result = await service.replaceLineup(
        'chan-1',
        { slots: [callInInput(), newsInput()] },
        owner,
      );

      expect(rng).toHaveBeenCalledTimes(2);
      expect(result.loopOrder).toEqual([2, 1]);
      expect(channel.nextSlotPosition).toBe(2);
      expect(result.slots.map((slot) => slot.sources)).toEqual([
        [{ kind: 'reddit', id: 'sub-1' }],
        [
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ],
      ]);
    });

    it('uses the injected RNG and always keeps all positions in the loop order', async () => {
      txChannelRepo.findOne.mockResolvedValue(makeChannel());
      rng
        .mockReturnValueOnce(0.1)
        .mockReturnValueOnce(0.2)
        .mockReturnValueOnce(0.3);

      const result = await service.replaceLineup(
        'chan-1',
        {
          slots: [
            callInInput(),
            newsInput({ storyCount: 1 }),
            callInInput({ sources: [{ kind: 'reddit', id: 'sub-2' }] }),
            newsInput({ sources: [{ kind: 'rss', id: 'feed-1' }] }),
          ],
        },
        owner,
      );

      expect(rng).toHaveBeenCalled();
      expect([...(result.loopOrder ?? [])].sort()).toEqual([1, 2, 3, 4]);
      expect(result.nextSlotPosition).toBe(result.loopOrder?.[0]);
    });
  });

  describe('listAttachedSources', () => {
    it('returns each attached source once, sorted by kind and id', async () => {
      slotSourceRepo.find.mockResolvedValue([
        new SlotSource('slot-1', 'reddit', 'sub-b', 'ss-1'),
        new SlotSource('slot-1', 'reddit', 'sub-a', 'ss-2'),
        new SlotSource('slot-2', 'rss', 'feed-1', 'ss-3'),
        new SlotSource('slot-3', 'reddit', 'sub-a', 'ss-4'),
      ]);

      await expect(service.listAttachedSources()).resolves.toEqual([
        { kind: 'reddit', id: 'sub-a' },
        { kind: 'reddit', id: 'sub-b' },
        { kind: 'rss', id: 'feed-1' },
      ]);
      expect(slotSourceRepo.find).toHaveBeenCalledWith({});
    });
  });

  describe('shuffleLoopOrder', () => {
    it('shuffles positions deterministically with the injected RNG', () => {
      const slots = [
        { position: 1, kind: 'call_in' as const },
        { position: 2, kind: 'call_in' as const },
        { position: 3, kind: 'news_roundup' as const },
        { position: 4, kind: 'call_in' as const },
      ];
      const random = jest.fn().mockReturnValue(0);

      expect(shuffleLoopOrder(slots, random)).toEqual([2, 3, 4, 1]);
    });

    it('re-rolls only while the kind sequence repeats and another exists', () => {
      const slots = [
        { position: 1, kind: 'call_in' as const },
        { position: 2, kind: 'news_roundup' as const },
      ];
      const random = jest
        .fn()
        .mockReturnValueOnce(0.9)
        .mockReturnValueOnce(0.1);

      expect(
        shuffleLoopOrder(slots, random, ['call_in', 'news_roundup']),
      ).toEqual([2, 1]);
      expect(random).toHaveBeenCalledTimes(2);
    });

    it('does not re-roll when every slot has the same kind', () => {
      const slots = [
        { position: 1, kind: 'call_in' as const },
        { position: 2, kind: 'call_in' as const },
      ];
      const random = jest.fn().mockReturnValue(0.9);

      expect(shuffleLoopOrder(slots, random, ['call_in', 'call_in'])).toEqual([
        1, 2,
      ]);
      expect(random).toHaveBeenCalledTimes(1);
    });

    it('terminates with a different kind sequence even when the RNG is degenerate', () => {
      const slots = [
        { position: 1, kind: 'call_in' as const },
        { position: 2, kind: 'news_roundup' as const },
      ];
      const random = jest.fn().mockReturnValue(0.9);

      expect(
        shuffleLoopOrder(slots, random, ['call_in', 'news_roundup']),
      ).toEqual([2, 1]);
    });

    it('returns an empty order for an empty line-up', () => {
      expect(shuffleLoopOrder([], jest.fn())).toEqual([]);
    });
  });

  describe('nextSlot', () => {
    it('reads the slot at the cursor and points at the next loop entry', async () => {
      const channel = makeChannel({ loopOrder: [2, 1], nextSlotPosition: 2 });
      const first = makeSlot('slot-1', 'call_in', 1);
      const second = makeSlot('slot-2', 'news_roundup', 2, 900, {
        storyCount: 2,
      });
      channelRepo.findOne.mockResolvedValue(channel);
      slotRepo.find.mockResolvedValue([first, second]);
      slotSourceRepo.find.mockResolvedValue([
        new SlotSource('slot-1', 'reddit', 'sub-1', 'ss-1'),
        new SlotSource('slot-2', 'rss', 'feed-1', 'ss-2'),
      ]);

      const start = await service.nextSlot('chan-1', null);
      expect(start?.slot.position).toBe(2);
      expect(start?.cursor).toBe(2);
      expect(start?.nextCursor).toBe(1);
      expect(start?.loopOrder).toEqual([2, 1]);
      expect(start?.slot.sources).toEqual([{ kind: 'rss', id: 'feed-1' }]);

      const end = await service.nextSlot('chan-1', 1);
      expect(end?.slot.position).toBe(1);
      expect(end?.nextCursor).toBeNull();
    });

    it('returns null when there is no slot at the cursor or no line-up', async () => {
      const channel = makeChannel({ loopOrder: [1], nextSlotPosition: 1 });
      channelRepo.findOne.mockResolvedValue(channel);
      slotRepo.find.mockResolvedValue([makeSlot('slot-1', 'call_in', 1)]);

      await expect(service.nextSlot('chan-1', 9)).resolves.toBeNull();

      slotRepo.find.mockResolvedValue([]);
      await expect(service.nextSlot('chan-1', null)).resolves.toBeNull();
    });

    it('falls back to positional order when loop_order is missing and rejects a missing channel', async () => {
      const channel = makeChannel({ loopOrder: null, nextSlotPosition: 1 });
      channelRepo.findOne.mockResolvedValue(channel);
      slotRepo.find.mockResolvedValue([
        makeSlot('slot-1', 'call_in', 1),
        makeSlot('slot-2', 'news_roundup', 2),
      ]);

      const result = await service.nextSlot('chan-1', 1);
      expect(result?.nextCursor).toBe(2);
      expect(result?.loopOrder).toEqual([1, 2]);

      channelRepo.findOne.mockResolvedValue(null);
      await expect(service.nextSlot('missing', null)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('ensureLoopOrder', () => {
    it('generates and persists a shuffled loop order from current slots when missing', async () => {
      const channel = makeChannel({ loopOrder: null, nextSlotPosition: 1 });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([
        makeSlot('slot-1', 'call_in', 1),
        makeSlot('slot-2', 'news_roundup', 2),
        makeSlot('slot-3', 'call_in', 3),
      ]);

      const order = await service.ensureLoopOrder('chan-1');

      expect(order).toEqual([2, 3, 1]);
      expect(channel.loopOrder).toEqual([2, 3, 1]);
      expect(channel.nextSlotPosition).toBe(2);
      expect(rng).toHaveBeenCalledTimes(2);
      expect(em.flush).toHaveBeenCalled();
    });

    it('returns an existing loop order without reshuffling or writing', async () => {
      const channel = makeChannel({
        loopOrder: [3, 1, 2],
        nextSlotPosition: 1,
      });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([
        makeSlot('slot-1', 'call_in', 1),
        makeSlot('slot-2', 'news_roundup', 2),
        makeSlot('slot-3', 'call_in', 3),
      ]);

      await expect(service.ensureLoopOrder('chan-1')).resolves.toEqual([
        3, 1, 2,
      ]);

      expect(rng).not.toHaveBeenCalled();
      expect(em.flush).not.toHaveBeenCalled();
      expect(channel.nextSlotPosition).toBe(1);
    });

    it('returns null when there are no slots and rejects a missing channel', async () => {
      const channel = makeChannel({ loopOrder: null, nextSlotPosition: 1 });
      txChannelRepo.findOne.mockResolvedValue(channel);
      txSlotRepo.find.mockResolvedValue([]);

      await expect(service.ensureLoopOrder('chan-1')).resolves.toBeNull();
      expect(rng).not.toHaveBeenCalled();

      txChannelRepo.findOne.mockResolvedValue(null);
      await expect(service.ensureLoopOrder('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
