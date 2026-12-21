import 'reflect-metadata';
import { MikroORM } from '@mikro-orm/postgresql';
import { LockMode, RequestContext } from '@mikro-orm/core';
import { PinoLogger } from 'nestjs-pino';
import config from '../infrastructure/database/mikro-orm.config';
import {
  MAX_SCRIPT_REJECTIONS_PER_RUN,
  QueueService,
  type BlockSegmentSpec,
} from './queue.service';
import { Channel } from './entities/channel.entity';
import { Slot } from './entities/slot.entity';
import { Segment, TalkSegment } from './entities/segment.entity';
import { ChannelVoiceRotation } from './entities/channel-voice-rotation.entity';
import { SegmentVoiceCast } from './entities/segment-voice-cast.entity';
import type { VoiceCast } from '../voice/types/audio.types';
import {
  ChannelSchema,
  ChannelVoiceRotationSchema,
  SegmentSchema,
  SlotSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { StorySchema } from '../infrastructure/database/schemas/story.schema';
import { encodeScript } from '../script/script-document';

const BREAK_LINER: BlockSegmentSpec = {
  kind: 'break_liner',
  audioUrl: 'break_liners/back-01.mp3',
  durationSeconds: 4,
};

const MUSIC: BlockSegmentSpec = {
  kind: 'music',
  title: 'Song',
  artist: 'Artist',
  audioUrl: 'music/song.mp3',
  durationSeconds: 180,
};

function makeScriptDocument(kind: 'call_in' | 'news_roundup' = 'call_in') {
  if (kind === 'news_roundup') {
    return encodeScript({
      slotId: 'slot-1',
      kind: 'news_roundup',
      storyIds: ['story-1'],
      outline: null,
      turns: Array.from({ length: 5 }, () => ({
        speaker: 'Bob' as const,
        text: 'A short news line for the stored document.',
        delivery: { style: 'documentary' as const },
      })),
    });
  }
  return encodeScript({
    slotId: 'slot-1',
    kind: 'call_in',
    storyIds: ['story-1'],
    outline:
      '## STEP 1: OPEN\n## STEP 2: CALL\n## STEP 3: TALK\n## STEP 4: CLOSE',
    turns: [
      { speaker: 'Nina', text: 'Hello there.', delivery: { style: 'warm' } },
      { speaker: 'Sam', text: 'Hi there.', delivery: { style: 'cheerful' } },
      {
        speaker: 'Caller',
        text: 'This is my story.',
        delivery: { style: 'tender' },
      },
      {
        speaker: 'Nina',
        text: 'Thanks for sharing.',
        delivery: { style: 'calm' },
      },
      { speaker: 'Sam', text: 'Goodbye.', delivery: { style: 'serious' } },
    ],
  });
}

const CALL_IN_VOICE_CAST: VoiceCast = {
  voiceCatalogVersion: 'test-catalog-v1',
  assignments: [
    { speaker: 'Nina', voiceId: 'host-nina', rotating: false },
    { speaker: 'Sam', voiceId: 'host-sam', rotating: false },
    { speaker: 'Caller', voiceId: 'caller-one', rotating: true },
  ],
};

const NEWS_VOICE_CAST: VoiceCast = {
  voiceCatalogVersion: 'test-catalog-v1',
  assignments: [{ speaker: 'Bob', voiceId: 'host-bob', rotating: false }],
};

function talkSpec(overrides: Partial<BlockSegmentSpec> = {}): BlockSegmentSpec {
  const slotKind = overrides.slotKind ?? 'call_in';
  return {
    kind: 'talk',
    slotId: 'slot-1',
    slotKind,
    slotPosition: 1,
    storyIds: ['story-1'],
    audioUrl: 'audio/talk-1.mp3',
    durationSeconds: 900,
    script: makeScriptDocument(slotKind),
    voiceCast: slotKind === 'call_in' ? CALL_IN_VOICE_CAST : NEWS_VOICE_CAST,
    rotationHints: [],
    ...overrides,
  };
}

function makeSlot(
  id: string,
  kind: 'call_in' | 'news_roundup',
  position: number,
  overrides: {
    storyCount?: number;
    focus?: string | null;
    maxItemsPerSource?: number | null;
  } = {},
): Slot {
  const slot = new Slot(kind, position, 900, 'chan-1', id);
  if (overrides.storyCount !== undefined)
    slot.storyCount = overrides.storyCount;
  if (overrides.focus !== undefined) slot.focus = overrides.focus;
  if (overrides.maxItemsPerSource !== undefined) {
    slot.maxItemsPerSource = overrides.maxItemsPerSource;
  }
  return slot;
}

function defaultSlots(): Slot[] {
  return [
    makeSlot('slot-1', 'call_in', 1),
    makeSlot('slot-2', 'news_roundup', 2, {
      storyCount: 2,
      maxItemsPerSource: 1,
    }),
    makeSlot('slot-3', 'call_in', 3),
    makeSlot('slot-4', 'call_in', 4),
  ];
}

interface HeldStory {
  id: string;
  channelId: string;
  status: string;
  heldBySlotId: string | null;
  heldByClaimId: string | null;
}

function heldStory(
  id = 'story-1',
  overrides: Partial<HeldStory> = {},
): HeldStory {
  return {
    id,
    channelId: 'chan-1',
    status: 'held',
    heldBySlotId: 'slot-1',
    heldByClaimId: 'tok-1',
    ...overrides,
  };
}

function buildHarness(
  options: {
    claim?: string | null;
    loopOrder?: number[] | null;
    nextSlotPosition?: number;
    slots?: Slot[];
    stories?: HeldStory[];
  } = {},
) {
  let currentClaim = options.claim === undefined ? 'tok-1' : options.claim;
  const channel = new Channel('Rock', 'public', 'owner-1', 'chan-1');
  channel.loopOrder =
    options.loopOrder === undefined ? [1, 2, 3, 4] : options.loopOrder;
  channel.nextSlotPosition = options.nextSlotPosition ?? 1;
  Object.defineProperty(channel, 'bufferClaimId', {
    configurable: true,
    get: () => currentClaim,
    set: (value: string | null) => {
      currentClaim = value;
    },
  });

  const slots = [...(options.slots ?? defaultSlots())];
  const stories = [...(options.stories ?? [])];
  let persisted: Segment[] = [];
  const allPersisted: unknown[] = [];
  const rotationRows: ChannelVoiceRotation[] = [];
  const persistedInTransaction: boolean[] = [];
  let sequence = 0;
  let transactionCount = 0;
  let inTransaction = false;

  const channelRepo = {
    findOne: jest.fn().mockResolvedValue(channel),
    nativeUpdate: jest.fn(
      (_criteria: unknown, values: Record<string, unknown>) => {
        if ('bufferClaimId' in values) {
          currentClaim = (values.bufferClaimId as string | null) ?? null;
        }
        return Promise.resolve(1);
      },
    ),
    find: jest.fn().mockResolvedValue([]),
  };

  const segmentRepo = {
    count: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
  };

  const slotRepo = {
    find: jest.fn(() => Promise.resolve(slots)),
  };

  const rotationRepo = {
    find: jest.fn(() => Promise.resolve(rotationRows)),
  };

  const storyRepo = {
    find: jest.fn((where: { id?: { $in?: string[] } }) => {
      const ids = where?.id?.$in ?? [];
      return Promise.resolve(stories.filter((story) => ids.includes(story.id)));
    }),
  };

  const media = {
    getRandomMusic: jest.fn().mockResolvedValue({
      filePath: 'music/song.mp3',
      durationSeconds: 180,
      title: 'Song',
      artist: 'Artist',
    }),
    getRandomJingle: jest.fn().mockResolvedValue({
      filePath: 'jingle.mp3',
      durationSeconds: 5,
      name: 'Jingle Bell',
    }),
    getRandomBreakLiner: jest.fn().mockResolvedValue({
      filePath: 'break_liners/back-01.mp3',
      durationSeconds: 4,
      text: 'We will be right back.',
    }),
  };

  const storyContract = {
    commitAired: jest.fn().mockResolvedValue(undefined),
    releaseHolds: jest.fn().mockResolvedValue(undefined),
  };

  const slotFiller = {
    fillBlock: jest.fn().mockResolvedValue({
      specs: [] as BlockSegmentSpec[],
      stopReason: 'loop-end',
    }),
  };

  const em: {
    persist: jest.Mock;
    flush: jest.Mock;
    getRepository: jest.Mock;
    transactional: jest.Mock;
    fork: jest.Mock;
  } = {
    fork: jest.fn(() => em),
    persist: jest.fn((entity: unknown) => {
      allPersisted.push(entity);
      if (entity instanceof Segment) {
        persisted.push(entity);
        persistedInTransaction.push(inTransaction);
      }
    }),
    flush: jest.fn(() => {
      for (const entity of allPersisted) {
        if (!(entity as { id?: string }).id) {
          sequence += 1;
          (entity as { _id: string })._id = `seg-${sequence}`;
        }
        if (
          entity instanceof ChannelVoiceRotation &&
          !rotationRows.includes(entity)
        ) {
          rotationRows.push(entity);
        }
      }
      return Promise.resolve();
    }),
    getRepository: jest.fn((cls: unknown) => {
      if (cls === ChannelSchema) return channelRepo;
      if (cls === SegmentSchema) return segmentRepo;
      if (cls === SlotSchema) return slotRepo;
      if (cls === StorySchema) return storyRepo;
      if (cls === ChannelVoiceRotationSchema) return rotationRepo;
      throw new Error('unexpected repository');
    }),
    transactional: jest.fn(async <T>(cb: (tx: unknown) => Promise<T>) => {
      transactionCount += 1;
      const snapshot = [...persisted];
      inTransaction = true;
      try {
        return await cb(em);
      } catch (err) {
        persisted = snapshot;
        throw err;
      } finally {
        inTransaction = false;
      }
    }),
  };

  const rng = jest.fn().mockReturnValue(0);

  const service = new QueueService(
    channelRepo as never,
    segmentRepo as never,
    em as never,
    media,
    storyContract as never,
    slotFiller as never,
    rng as never,
  );

  return {
    service,
    channel,
    channelRepo,
    segmentRepo,
    slotRepo,
    storyRepo,
    rotationRepo,
    rotationRows,
    allPersisted,
    media,
    storyContract,
    slotFiller,
    em,
    rng,
    slots,
    stories,
    get persisted(): Segment[] {
      return persisted;
    },
    persistedInTransaction,
    get transactionCount(): number {
      return transactionCount;
    },
  };
}

type Harness = ReturnType<typeof buildHarness>;

function holdStoriesForLease(harness: Harness, lease: { token: string }): void {
  for (const story of harness.stories) {
    story.heldByClaimId = lease.token;
  }
}

describe('QueueService', () => {
  describe('appendBlock', () => {
    it('writes a talk block, commits aired stories on the same transaction and advances the cursor', async () => {
      const h = buildHarness({ stories: [heldStory()] });

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        BREAK_LINER,
        MUSIC,
      ]);

      expect(written).toBe(3);
      expect(h.em.transactional).toHaveBeenCalledTimes(1);
      expect(h.channelRepo.findOne).toHaveBeenCalledWith(
        { id: 'chan-1' },
        expect.objectContaining({ lockMode: LockMode.PESSIMISTIC_WRITE }),
      );
      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.persisted.map((item) => item.playOrder)).toEqual([1, 2, 3]);
      const talk = h.persisted[0] as TalkSegment;
      expect(talk).toBeInstanceOf(TalkSegment);
      expect(talk.slotId).toBe('slot-1');
      expect(talk.slotKind).toBe('call_in');
      expect(talk.status).toBe('ready');
      expect(talk.audioUrl).toBe('audio/talk-1.mp3');
      expect(talk.durationSeconds).toBe(900);
      expect(talk.script).toEqual(makeScriptDocument());
      expect(talk.script!.outline).toContain('STEP 1');
      expect(talk.script!.version).toBe(2);
      expect(h.storyContract.commitAired).toHaveBeenCalledWith(
        {
          channelId: 'chan-1',
          segmentId: talk.id,
          holdToken: 'tok-1',
          storyIds: ['story-1'],
        },
        h.em,
      );
      expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
      expect(h.channel.nextSlotPosition).toBe(2);
      expect(h.channel.loopOrder).toEqual([1, 2, 3, 4]);
      expect(h.rng).not.toHaveBeenCalled();
      expect(h.persistedInTransaction.every((inside) => inside)).toBe(true);
    });

    it('records the immutable cast and advances channel rotation in the append transaction', async () => {
      const h = buildHarness({ stories: [heldStory()] });

      expect(await h.service.appendBlock('chan-1', 'tok-1', [talkSpec()])).toBe(
        1,
      );
      const casts = h.allPersisted.filter(
        (entry): entry is SegmentVoiceCast => entry instanceof SegmentVoiceCast,
      );
      expect(casts.map((entry) => [entry.speaker, entry.voiceId])).toEqual([
        ['Nina', 'host-nina'],
        ['Sam', 'host-sam'],
        ['Caller', 'caller-one'],
      ]);
      expect(
        casts.every((entry) => entry.segmentId === h.persisted[0].id),
      ).toBe(true);
      expect(h.rotationRows).toHaveLength(1);
      expect(h.rotationRows[0].speaker).toBe('Caller');
      expect(h.rotationRows[0].lastVoiceId).toBe('caller-one');
      expect(h.rotationRows[0].voiceCatalogVersion).toBe('test-catalog-v1');
    });

    it('rejects a stale rotation chain without writing a segment, cast or cursor', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      h.rotationRows.push(
        new ChannelVoiceRotation(
          'chan-1',
          'Caller',
          'caller-one',
          'test-catalog-v1',
        ),
      );

      // The spec claims a fresh start (no hint), but the channel is already at caller-one.
      expect(await h.service.appendBlock('chan-1', 'tok-1', [talkSpec()])).toBe(
        0,
      );
      expect(h.persisted).toEqual([]);
      expect(h.rotationRows).toHaveLength(1);
      expect(h.rotationRows[0].lastVoiceId).toBe('caller-one');
    });

    it('rejects a second call-in talk whose cast is not the successor of the first', async () => {
      const h = buildHarness({
        stories: [
          heldStory('story-1', { heldBySlotId: 'slot-1' }),
          heldStory('story-3', { heldBySlotId: 'slot-3' }),
        ],
      });
      const first = talkSpec();
      const second = talkSpec({
        slotId: 'slot-3',
        slotPosition: 3,
        storyIds: ['story-3'],
        audioUrl: 'audio/talk-3.mp3',
      });

      expect(
        await h.service.appendBlock('chan-1', 'tok-1', [first, second]),
      ).toBe(0);
      expect(h.persisted).toEqual([]);
    });

    it('commits two talk specs in order', async () => {
      const h = buildHarness({
        stories: [
          heldStory('story-1', { heldBySlotId: 'slot-1' }),
          heldStory('story-2', { heldBySlotId: 'slot-2' }),
          heldStory('story-3', { heldBySlotId: 'slot-2' }),
        ],
      });

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        talkSpec({
          slotId: 'slot-2',
          slotKind: 'news_roundup',
          slotPosition: 2,
          storyIds: ['story-2', 'story-3'],
          audioUrl: 'audio/talk-2.mp3',
        }),
        BREAK_LINER,
      ]);

      expect(written).toBe(3);
      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'talk',
        'break_liner',
      ]);
      expect(h.persisted.map((item) => item.playOrder)).toEqual([1, 2, 3]);
      const first = h.persisted[0] as TalkSegment;
      const second = h.persisted[1] as TalkSegment;
      expect(first.slotId).toBe('slot-1');
      expect(first.slotKind).toBe('call_in');
      expect(second.slotId).toBe('slot-2');
      expect(second.slotKind).toBe('news_roundup');
      expect(h.storyContract.commitAired).toHaveBeenNthCalledWith(
        1,
        {
          channelId: 'chan-1',
          segmentId: first.id,
          holdToken: 'tok-1',
          storyIds: ['story-1'],
        },
        h.em,
      );
      expect(h.storyContract.commitAired).toHaveBeenNthCalledWith(
        2,
        {
          channelId: 'chan-1',
          segmentId: second.id,
          holdToken: 'tok-1',
          storyIds: ['story-2', 'story-3'],
        },
        h.em,
      );
      expect(h.channel.nextSlotPosition).toBe(3);
      expect(h.channel.loopOrder).toEqual([1, 2, 3, 4]);
    });

    it('rerolls the next loop order with the injected RNG when a block completes the loop', async () => {
      const h = buildHarness({
        loopOrder: [1, 2],
        nextSlotPosition: 1,
        slots: [
          makeSlot('slot-1', 'call_in', 1),
          makeSlot('slot-2', 'news_roundup', 2, {
            storyCount: 1,
          }),
        ],
        stories: [
          heldStory('story-1', { heldBySlotId: 'slot-1' }),
          heldStory('story-2', { heldBySlotId: 'slot-2' }),
        ],
      });
      h.rng
        .mockReturnValueOnce(0.9)
        .mockReturnValueOnce(0.1)
        .mockReturnValue(0.5);

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        talkSpec({
          slotId: 'slot-2',
          slotKind: 'news_roundup',
          slotPosition: 2,
          storyIds: ['story-2'],
          audioUrl: 'audio/talk-2.mp3',
        }),
        BREAK_LINER,
      ]);

      expect(written).toBe(3);
      expect(h.rng).toHaveBeenCalledTimes(2);
      expect(h.channel.loopOrder).toEqual([2, 1]);
      expect(h.channel.nextSlotPosition).toBe(2);
    });

    it('shuffles a completing loop with the injected RNG when kinds differ and points at the first entry', async () => {
      const h = buildHarness({
        loopOrder: [1, 2, 3, 4],
        nextSlotPosition: 3,
        stories: [
          heldStory('story-3', { heldBySlotId: 'slot-3' }),
          heldStory('story-4', { heldBySlotId: 'slot-4' }),
        ],
      });

      await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec({
          slotId: 'slot-3',
          slotPosition: 3,
          storyIds: ['story-3'],
        }),
        talkSpec({
          slotId: 'slot-4',
          slotPosition: 4,
          storyIds: ['story-4'],
          audioUrl: 'audio/talk-4.mp3',
          voiceCast: {
            ...CALL_IN_VOICE_CAST,
            assignments: CALL_IN_VOICE_CAST.assignments.map((entry) =>
              entry.rotating ? { ...entry, voiceId: 'caller-two' } : entry,
            ),
          },
          rotationHints: [
            {
              speaker: 'Caller',
              afterVoiceId: 'caller-one',
              afterVoiceCatalogVersion: 'test-catalog-v1',
            },
          ],
        }),
      ]);

      expect(h.rng).toHaveBeenCalledTimes(3);
      expect(h.channel.loopOrder).toEqual([2, 3, 4, 1]);
      expect(h.channel.nextSlotPosition).toBe(2);
    });

    it('does not reshuffle or move the cursor for a break-only or music-only block', async () => {
      const h = buildHarness();
      h.channel.loopOrder = [3, 1, 2, 4];
      h.channel.nextSlotPosition = 3;

      const written = await h.service.appendBlock('chan-1', null, [
        BREAK_LINER,
        MUSIC,
      ]);

      expect(written).toBe(2);
      expect(h.persisted.map((item) => item.type)).toEqual([
        'break_liner',
        'music',
      ]);
      expect(h.storyContract.commitAired).not.toHaveBeenCalled();
      expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
      expect(h.channel.nextSlotPosition).toBe(3);
      expect(h.channel.loopOrder).toEqual([3, 1, 2, 4]);
      expect(h.rng).not.toHaveBeenCalled();
    });

    it('prepends the return jingle when the tail is music and the block starts with talk', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      h.segmentRepo.findOne.mockResolvedValue({ playOrder: 4, type: 'music' });

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        BREAK_LINER,
        MUSIC,
      ]);

      expect(written).toBe(4);
      expect(h.persisted.map((item) => item.type)).toEqual([
        'jingle',
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.persisted.map((item) => item.playOrder)).toEqual([5, 6, 7, 8]);
      expect(h.channel.nextSlotPosition).toBe(2);
    });

    it('discards the block and releases holds when the claim changed hands', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      h.channel.bufferClaimId = 'tok-from-another-run';

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        BREAK_LINER,
      ]);

      expect(written).toBe(0);
      expect(h.persisted).toEqual([]);
      expect(h.storyContract.commitAired).not.toHaveBeenCalled();
      expect(h.storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1'],
        holdToken: 'tok-1',
      });
      expect(h.channel.nextSlotPosition).toBe(1);
    });

    it('rolls everything back and releases holds when committing aired stories fails', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      h.storyContract.commitAired.mockRejectedValueOnce(
        new Error('hold conflict'),
      );

      const written = await h.service.appendBlock('chan-1', 'tok-1', [
        talkSpec(),
        BREAK_LINER,
      ]);

      expect(written).toBe(0);
      expect(h.em.transactional).toHaveBeenCalledTimes(1);
      expect(h.persisted).toEqual([]);
      expect(h.storyContract.commitAired).toHaveBeenCalledTimes(1);
      expect(h.storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1'],
        holdToken: 'tok-1',
      });
      expect(h.channel.nextSlotPosition).toBe(1);
      expect(h.channel.loopOrder).toEqual([1, 2, 3, 4]);
    });

    it('returns zero without opening a transaction for an empty block', async () => {
      const h = buildHarness();

      const written = await h.service.appendBlock('chan-1', 'tok-1', []);

      expect(written).toBe(0);
      expect(h.em.transactional).not.toHaveBeenCalled();
      expect(h.em.persist).not.toHaveBeenCalled();
      expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
    });

    it('uses the renamed script rejection cap constant', () => {
      expect(MAX_SCRIPT_REJECTIONS_PER_RUN).toBe(2);
    });

    describe('single-transaction validation failures', () => {
      async function expectAborted(
        h: Harness,
        specs: BlockSegmentSpec[],
        claimToken: string | null = 'tok-1',
      ): Promise<void> {
        const beforeCursor = h.channel.nextSlotPosition;
        const beforeOrder = [...(h.channel.loopOrder ?? [])];
        const written = await h.service.appendBlock(
          'chan-1',
          claimToken,
          specs,
        );
        expect(written).toBe(0);
        expect(h.em.transactional).toHaveBeenCalledTimes(1);
        expect(h.persisted).toEqual([]);
        expect(h.storyContract.commitAired).not.toHaveBeenCalled();
        expect(h.channel.nextSlotPosition).toBe(beforeCursor);
        expect([...(h.channel.loopOrder ?? [])]).toEqual(beforeOrder);
        const storyIds = [
          ...new Set(
            specs
              .filter((spec) => spec.kind === 'talk')
              .flatMap((spec) => spec.storyIds ?? []),
          ),
        ];
        if (claimToken !== null && storyIds.length > 0) {
          expect(h.storyContract.releaseHolds).toHaveBeenCalledWith({
            storyIds,
            holdToken: claimToken,
          });
        } else {
          expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
        }
      }

      it('aborts on a stale cursor', async () => {
        const h = buildHarness({
          nextSlotPosition: 2,
          stories: [heldStory()],
        });
        await expectAborted(h, [talkSpec(), BREAK_LINER]);
      });

      it('aborts when the slot kind changed', async () => {
        const h = buildHarness({ stories: [heldStory()] });
        h.slots[0] = makeSlot('slot-1', 'news_roundup', 1);
        await expectAborted(h, [talkSpec(), BREAK_LINER]);
      });

      it('aborts when the slot position changed', async () => {
        const h = buildHarness({ stories: [heldStory()] });
        h.slots[0] = makeSlot('slot-1', 'call_in', 2);
        await expectAborted(h, [talkSpec(), BREAK_LINER]);
      });

      it('aborts when the slot no longer exists', async () => {
        const h = buildHarness({ stories: [heldStory()] });
        await expectAborted(h, [
          talkSpec({ slotId: 'slot-missing' }),
          BREAK_LINER,
        ]);
      });

      it('aborts when the loop order changed under the block', async () => {
        const h = buildHarness({
          loopOrder: [1, 3, 2, 4],
          nextSlotPosition: 1,
          stories: [
            heldStory('story-1', { heldBySlotId: 'slot-1' }),
            heldStory('story-2', { heldBySlotId: 'slot-2' }),
          ],
        });
        await expectAborted(h, [
          talkSpec(),
          talkSpec({
            slotId: 'slot-2',
            slotKind: 'news_roundup',
            slotPosition: 2,
            storyIds: ['story-2'],
            audioUrl: 'audio/talk-2.mp3',
          }),
        ]);
      });

      it('aborts when the cursor is not in the loop order', async () => {
        const h = buildHarness({
          nextSlotPosition: 5,
          stories: [heldStory()],
        });
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts when the channel has no loop order for a talk block', async () => {
        const h = buildHarness({
          loopOrder: null,
          stories: [heldStory()],
        });
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts when a block crosses into the next loop', async () => {
        const h = buildHarness({
          loopOrder: [1, 2],
          nextSlotPosition: 2,
          stories: [
            heldStory('story-1', { heldBySlotId: 'slot-1' }),
            heldStory('story-2', { heldBySlotId: 'slot-2' }),
          ],
        });
        const written = await h.service.appendBlock('chan-1', 'tok-1', [
          talkSpec({
            slotId: 'slot-2',
            slotKind: 'news_roundup',
            slotPosition: 2,
            storyIds: ['story-2'],
          }),
          talkSpec({ slotId: 'slot-1', slotPosition: 1 }),
        ]);
        expect(written).toBe(0);
        expect(h.persisted).toEqual([]);
        expect(h.storyContract.releaseHolds).toHaveBeenCalledWith({
          storyIds: ['story-2', 'story-1'],
          holdToken: 'tok-1',
        });
      });

      it('aborts on duplicate story ids across the block', async () => {
        const h = buildHarness({ stories: [heldStory()] });
        await expectAborted(h, [
          talkSpec(),
          talkSpec({
            slotId: 'slot-2',
            slotKind: 'news_roundup',
            slotPosition: 2,
            storyIds: ['story-1'],
            audioUrl: 'audio/talk-2.mp3',
          }),
        ]);
      });

      it('aborts when a story is not held', async () => {
        const h = buildHarness({
          stories: [heldStory('story-1', { status: 'approved' })],
        });
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts when a story is held by another claim token', async () => {
        const h = buildHarness({
          stories: [heldStory('story-1', { heldByClaimId: 'other-token' })],
        });
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts when a story is held by another slot', async () => {
        const h = buildHarness({
          stories: [heldStory('story-1', { heldBySlotId: 'slot-2' })],
        });
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts when a story row is missing', async () => {
        const h = buildHarness();
        await expectAborted(h, [talkSpec()]);
      });

      it('aborts a talk block without a claim token without releasing anything', async () => {
        const h = buildHarness({ stories: [heldStory()] });
        await expectAborted(h, [talkSpec()], null);
      });
    });
  });

  describe('the run', () => {
    function enableRunHarness(
      h: Harness,
      specs: BlockSegmentSpec[],
      stopReason = 'max-talk-slots',
    ): void {
      h.segmentRepo.find.mockResolvedValue([]);
      h.segmentRepo.findOne.mockResolvedValue(null);
      h.slotFiller.fillBlock.mockImplementation(
        (_channelId: string, lease: { token: string }) => {
          holdStoriesForLease(h, lease);
          return Promise.resolve({ specs, stopReason });
        },
      );
    }

    it('writes the slot filler block and closes it with the break shape', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [talkSpec()]);

      await h.service.bufferAhead('chan-1');

      expect(h.slotFiller.fillBlock).toHaveBeenCalledTimes(1);
      const fillCall = h.slotFiller.fillBlock.mock.calls[0] as unknown[];
      const lease = fillCall[1] as {
        token: string;
        shouldStop: boolean;
      };
      const takeValues = h.channelRepo.nativeUpdate.mock.calls[0][1] as {
        bufferClaimId: string;
      };
      expect(lease.token).toBe(takeValues.bufferClaimId);
      expect(lease.shouldStop).toBe(false);
      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.persisted.map((item) => item.playOrder)).toEqual([1, 2, 3]);
      expect(h.storyContract.commitAired).toHaveBeenCalledWith(
        expect.objectContaining({ holdToken: lease.token }),
        h.em,
      );
      expect(h.channel.nextSlotPosition).toBe(2);
      expect(h.persistedInTransaction.every((inside) => inside)).toBe(true);
    });

    it('keeps the two-slot fill block followed by one break liner and one song', async () => {
      const h = buildHarness({
        stories: [
          heldStory('story-1', { heldBySlotId: 'slot-1' }),
          heldStory('story-2', { heldBySlotId: 'slot-2' }),
        ],
      });
      enableRunHarness(h, [
        talkSpec(),
        talkSpec({
          slotId: 'slot-2',
          slotKind: 'news_roundup',
          slotPosition: 2,
          storyIds: ['story-2'],
          audioUrl: 'audio/talk-2.mp3',
        }),
      ]);

      await h.service.bufferAhead('chan-1');

      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.persisted.map((item) => item.playOrder)).toEqual([1, 2, 3, 4]);
      expect(h.storyContract.commitAired).toHaveBeenCalledTimes(2);
      expect(h.channel.nextSlotPosition).toBe(3);
    });

    it('opens with the jingle when the show comes back after a song', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [talkSpec()]);
      h.segmentRepo.findOne.mockResolvedValue({
        playOrder: 6,
        type: 'music',
        durationSeconds: 200,
      });

      await h.service.bufferAhead('chan-1');

      expect(h.persisted.map((item) => item.type)).toEqual([
        'jingle',
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.media.getRandomJingle).toHaveBeenCalled();
      expect(h.channel.nextSlotPosition).toBe(2);
    });

    it('does not open with a jingle when nothing aired before the show', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [talkSpec()]);
      h.segmentRepo.findOne.mockResolvedValue(null);

      await h.service.bufferAhead('chan-1');

      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'break_liner',
        'music',
      ]);
      expect(h.media.getRandomJingle).not.toHaveBeenCalled();
    });

    it('opens the block even when there is no jingle to play', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [talkSpec()]);
      h.segmentRepo.findOne.mockResolvedValue({
        playOrder: 6,
        type: 'music',
        durationSeconds: 200,
      });
      h.media.getRandomJingle.mockRejectedValue(new Error('media pool empty'));

      await h.service.bufferAhead('chan-1');

      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'break_liner',
        'music',
      ]);
    });

    it('does not repeat the jingle when talk was already back', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [talkSpec()]);
      h.segmentRepo.findOne.mockResolvedValue({
        playOrder: 3,
        type: 'jingle',
        durationSeconds: 5,
      });

      await h.service.bufferAhead('chan-1');

      expect(h.persisted.map((item) => item.type)).toEqual([
        'talk',
        'break_liner',
        'music',
      ]);
    });

    it('writes nothing when the queue already has a healthy runway', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      h.segmentRepo.findOne.mockResolvedValue(null);
      h.segmentRepo.find.mockResolvedValue([
        { playOrder: 1, durationSeconds: 1200 },
      ]);

      await h.service.bufferAhead('chan-1');

      expect(h.slotFiller.fillBlock).not.toHaveBeenCalled();
      expect(h.em.persist).not.toHaveBeenCalled();
    });

    it('appends nothing when the slot filler produces no talk spec', async () => {
      const h = buildHarness({ stories: [heldStory()] });
      enableRunHarness(h, [], 'no-stories');

      await h.service.bufferAhead('chan-1');

      expect(h.slotFiller.fillBlock).toHaveBeenCalled();
      expect(h.em.persist).not.toHaveBeenCalled();
      expect(h.media.getRandomBreakLiner).not.toHaveBeenCalled();
      expect(h.media.getRandomMusic).not.toHaveBeenCalled();
      expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
    });
  });

  describe('buffering across instances', () => {
    const deferred = <T>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const takeCall = (h: Harness) => h.channelRepo.nativeUpdate.mock.calls[0];
    const renewCall = (h: Harness) => h.channelRepo.nativeUpdate.mock.calls[1];
    const releaseCall = (h: Harness) =>
      h.channelRepo.nativeUpdate.mock.calls[
        h.channelRepo.nativeUpdate.mock.calls.length - 1
      ];

    it('does not buffer a channel another instance is already buffering', async () => {
      const h = buildHarness();
      h.channelRepo.nativeUpdate.mockResolvedValueOnce(0);
      await h.service.bufferAhead('chan-taken');

      expect(h.slotFiller.fillBlock).not.toHaveBeenCalled();
      expect(h.em.persist).not.toHaveBeenCalled();
      expect(h.channelRepo.nativeUpdate).toHaveBeenCalledTimes(1);
    });

    it('claims the channel before buffering and releases it afterwards', async () => {
      const h = buildHarness();
      h.segmentRepo.find.mockResolvedValue([
        { playOrder: 1, durationSeconds: 1200 },
      ]);
      h.segmentRepo.findOne.mockResolvedValue(null);

      await h.service.bufferAhead('chan-free');

      expect(h.channelRepo.nativeUpdate).toHaveBeenCalledTimes(2);
      const [takeCriteria, takeValues] = takeCall(h);
      expect(takeCriteria).toMatchObject({ id: 'chan-free' });
      expect(takeValues).toHaveProperty('bufferClaimId');
      expect(takeValues).toHaveProperty('bufferClaimedAt');
      const [releaseCriteria, releaseValues] = releaseCall(h);
      expect(releaseCriteria).toMatchObject({
        id: 'chan-free',
        bufferClaimId: takeValues.bufferClaimId,
      });
      expect(releaseValues).toMatchObject({
        bufferClaimId: null,
        bufferClaimedAt: null,
      });
    });

    it('may take a claim whose previous owner went quiet', async () => {
      const h = buildHarness();

      await h.service.bufferAhead('chan-stale');

      const [takeCriteria] = takeCall(h) as [
        Record<string, unknown>,
        Record<string, unknown>,
      ];
      expect(takeCriteria.$or).toHaveLength(2);
      const stale = (takeCriteria.$or as Array<unknown>)[1] as {
        bufferClaimedAt: { $lt: Date };
      };
      const ageSeconds =
        (Date.now() - stale.bufferClaimedAt.$lt.getTime()) / 1000;
      expect(ageSeconds).toBeGreaterThanOrEqual(60);
      expect(ageSeconds).toBeLessThanOrEqual(120);
    });

    it('releases the claim even when buffering blows up', async () => {
      const h = buildHarness();
      h.channelRepo.findOne.mockRejectedValueOnce(
        new Error('database went away'),
      );

      await expect(h.service.bufferAhead('chan-boom')).rejects.toThrow(
        'database went away',
      );

      expect(h.channelRepo.nativeUpdate).toHaveBeenCalledTimes(2);
      const [releaseCriteria] = releaseCall(h);
      expect(releaseCriteria).toMatchObject({ id: 'chan-boom' });
    });

    it('keeps its claim alive while a slow batch runs', async () => {
      jest.useFakeTimers();
      try {
        const h = buildHarness();
        const parked = deferred<{
          specs: BlockSegmentSpec[];
          stopReason: string;
        }>();
        h.slotFiller.fillBlock.mockReturnValue(parked.promise);
        const running = h.service.bufferAhead('chan-slow');

        await jest.advanceTimersByTimeAsync(30_000);

        const [renewCriteria, renewValues] = renewCall(h);
        expect(renewCriteria).toMatchObject({
          id: 'chan-slow',
          bufferClaimId: (takeCall(h)[1] as { bufferClaimId: string })
            .bufferClaimId,
        });
        expect(renewValues).toHaveProperty('bufferClaimedAt');

        parked.resolve({ specs: [], stopReason: 'loop-end' });
        await running;
      } finally {
        jest.useRealTimers();
      }
    });

    it('stops before producing when its claim is gone', async () => {
      jest.useFakeTimers();
      try {
        const h = buildHarness();
        let resolveFill!: (value: {
          specs: BlockSegmentSpec[];
          stopReason: string;
        }) => void;
        let capturedLease: { token: string; shouldStop: boolean } | undefined;
        h.slotFiller.fillBlock.mockImplementation(
          (
            _channelId: string,
            lease: { token: string; shouldStop: boolean },
          ) => {
            capturedLease = lease;
            return new Promise((resolve) => {
              resolveFill = resolve;
            });
          },
        );
        const h2 = h;
        h2.channelRepo.nativeUpdate
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(0)
          .mockResolvedValue(1);
        const running = serviceBufferAhead(h2);
        await jest.advanceTimersByTimeAsync(30_000);
        expect(capturedLease?.shouldStop).toBe(true);
        resolveFill({ specs: [], stopReason: 'claim-lost' });
        await running;
        expect(h.persisted).toEqual([]);
        expect(h.storyContract.commitAired).not.toHaveBeenCalled();
        const [releaseCriteria] = releaseCall(h);
        expect(releaseCriteria).toMatchObject({
          id: 'chan-lost',
          bufferClaimId: (takeCall(h)[1] as { bufferClaimId: string })
            .bufferClaimId,
        });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('the watchdog', () => {
    function setupDrained(h: Harness): void {
      h.segmentRepo.find.mockResolvedValue([]);
    }

    function tailIs(h: Harness, type: string): void {
      h.segmentRepo.findOne.mockImplementation(
        (where: { playOrder?: unknown }) =>
          where?.playOrder
            ? Promise.resolve(null)
            : Promise.resolve({ playOrder: 4, type, durationSeconds: 200 }),
      );
    }

    function written(h: Harness): string[] {
      return h.persisted.map((item) => item.type);
    }

    it('announces and plays two songs when a conversation is about to run out', async () => {
      const h = buildHarness();
      setupDrained(h);
      tailIs(h, 'talk');

      await h.service.ensureFiller('chan-1');

      expect(written(h)).toEqual(['break_liner', 'music', 'music']);
      expect(h.persistedInTransaction.every((inside) => inside)).toBe(true);
      expect(h.transactionCount).toBe(1);
    });

    it('does not pick stories, commit aired stories or move the talk cursor', async () => {
      const h = buildHarness({
        stories: [heldStory()],
        nextSlotPosition: 2,
      });
      h.channel.loopOrder = [3, 2, 1, 4];
      setupDrained(h);
      tailIs(h, 'talk');

      await h.service.ensureFiller('chan-1');

      expect(h.slotFiller.fillBlock).not.toHaveBeenCalled();
      expect(h.storyContract.commitAired).not.toHaveBeenCalled();
      expect(h.storyContract.releaseHolds).not.toHaveBeenCalled();
      expect(h.channel.nextSlotPosition).toBe(2);
      expect(h.channel.loopOrder).toEqual([3, 2, 1, 4]);
      expect(written(h)).not.toContain('talk');
      expect(h.stories[0].status).toBe('held');
    });

    it('stays silent when a break has just played', async () => {
      const h = buildHarness();
      setupDrained(h);
      tailIs(h, 'music');

      await h.service.ensureFiller('chan-1');

      expect(written(h)).toEqual(['music', 'music']);
    });

    it('leaves the station alone when the runway is no longer short', async () => {
      const h = buildHarness();
      h.segmentRepo.find.mockResolvedValue([{ durationSeconds: 600 }]);
      tailIs(h, 'talk');

      await h.service.ensureFiller('chan-1');

      expect(h.em.persist).not.toHaveBeenCalled();
    });

    it('warns with how short the station was', async () => {
      const h = buildHarness();
      setupDrained(h);
      tailIs(h, 'talk');
      const warnSpy = jest
        .spyOn(PinoLogger.prototype, 'warn')
        .mockImplementation(() => {});

      await h.service.ensureFiller('chan-1');

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ channelId: 'chan-1', runwaySeconds: 0 }),
        expect.stringContaining('run out'),
      );
      warnSpy.mockRestore();
    });
  });

  describe('background request context', () => {
    let orm: MikroORM;

    beforeAll(async () => {
      orm = await MikroORM.init({ ...config, connect: false });
    });

    afterAll(async () => {
      await orm.close(true);
    });

    it('runs outside a request inside its own MikroORM context', async () => {
      const contexts: Array<unknown> = [];
      const backgroundRepo = {
        count: jest.fn(),
        find: jest.fn(),
        nativeUpdate: jest.fn().mockResolvedValue(1),
        findOne: jest.fn(() => {
          contexts.push(RequestContext.getEntityManager());
          return Promise.reject(new Error('stop-after-first-query'));
        }),
      };

      const background = new QueueService(
        backgroundRepo as never,
        backgroundRepo as never,
        orm.em,
        {} as never,
        {} as never,
        {} as never,
        () => 0,
      );

      await expect(background.bufferAhead('chan-context')).rejects.toThrow(
        'stop-after-first-query',
      );

      expect(contexts.length).toBeGreaterThan(0);
      expect(contexts[0]).toBeDefined();
    });
  });
});

function serviceBufferAhead(h: Harness): Promise<void> {
  return h.service.bufferAhead('chan-lost');
}
