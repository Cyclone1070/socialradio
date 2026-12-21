import 'reflect-metadata';
import { Channel } from './entities/channel.entity';
import { ChannelVoiceRotation } from './entities/channel-voice-rotation.entity';
import { LineupService, type NextSlotResult } from './lineup.service';
import { StoryContract } from '../story/story.contract';
import type {
  SlotPick,
  SlotPickResult,
  StoryMaterial,
} from '../story/types/story.types';
import type {
  Script,
  ScriptOutcome,
  ScriptRequest,
  ScriptTurn,
} from '../script/types/script.types';
import { encodeScript } from '../script/script-document';
import type { TalkData, VoiceCast } from '../voice/types/audio.types';
import { ContentContract } from '../content/content.contract';
import type { LineupSlotDto } from './dto/lineup-response.dto';
import {
  MAX_SCRIPT_REJECTIONS_PER_RUN,
  SlotFillerService,
  type SlotFillLease,
} from './slot-filler.service';

function makeSlot(overrides: Partial<LineupSlotDto> = {}): LineupSlotDto {
  return {
    id: 'slot-1',
    position: 1,
    kind: 'call_in',
    durationSeconds: 900,
    storyCount: 1,
    focus: null,
    maxItemsPerSource: null,
    sources: [{ kind: 'reddit', id: 'sub-1' }],
    ...overrides,
  };
}

function makeStory(
  id: string,
  overrides: Partial<StoryMaterial> = {},
): StoryMaterial {
  return {
    id,
    kind: 'call_in',
    title: id,
    score: 80,
    items: [],
    ...overrides,
  };
}

const VALID_CALL_IN_TURNS: ScriptTurn[] = [
  { speaker: 'Nina', text: 'Hello there.', delivery: { style: 'warm' } },
  { speaker: 'Sam', text: 'Hi there.', delivery: { style: 'cheerful' } },
  {
    speaker: 'Caller',
    text: 'This is my story.',
    delivery: { style: 'tender' },
  },
  { speaker: 'Nina', text: 'Thanks for sharing.', delivery: { style: 'calm' } },
  { speaker: 'Sam', text: 'Goodbye.', delivery: { style: 'serious' } },
];

const VALID_NEWS_TURNS: ScriptTurn[] = Array.from({ length: 5 }, () => ({
  speaker: 'Bob' as const,
  text: 'A short news line for the stored document.',
  delivery: { style: 'documentary' as const },
}));

const VALID_OUTLINE =
  '## STEP 1: OPEN\n## STEP 2: CALL\n## STEP 3: TALK\n## STEP 4: CLOSE';

interface ScriptOverrides {
  slotId?: string;
  kind?: 'call_in' | 'news_roundup';
  storyIds?: string[];
  outline?: string | null;
  turns?: ScriptTurn[];
}

function makeScript(overrides: ScriptOverrides = {}): Script {
  const kind = overrides.kind ?? 'call_in';
  const common = {
    slotId: overrides.slotId ?? 'slot-1',
    storyIds: overrides.storyIds ?? ['story-1'],
  };
  if (kind === 'news_roundup') {
    return {
      ...common,
      kind,
      outline: null,
      turns: overrides.turns ?? VALID_NEWS_TURNS,
    };
  }
  return {
    ...common,
    kind,
    outline: overrides.outline ?? VALID_OUTLINE,
    turns: overrides.turns ?? VALID_CALL_IN_TURNS,
  };
}

const DEFAULT_VOICE_CAST: VoiceCast = {
  voiceCatalogVersion: 'test-catalog-v1',
  assignments: [
    { speaker: 'Nina', voiceId: 'host-nina', rotating: false },
    { speaker: 'Sam', voiceId: 'host-sam', rotating: false },
    { speaker: 'Caller', voiceId: 'caller-one', rotating: true },
  ],
};

function makeTalkData(overrides: Partial<TalkData> = {}): TalkData {
  return {
    filePath: 'audio/talk-1.mp3',
    durationSeconds: 900,
    storyIds: ['story-1'],
    voiceCast: DEFAULT_VOICE_CAST,
    ...overrides,
  };
}

function makeLease(): SlotFillLease & { setLost: (lost: boolean) => void } {
  let lost = false;
  return {
    token: 'tok-1',
    setLost: (value: boolean) => {
      lost = value;
    },
    get shouldStop() {
      return lost;
    },
  };
}

function makeNextSlot(
  slot: LineupSlotDto,
  nextCursor: number | null,
  loopOrder: number[] = [slot.position],
): NextSlotResult {
  return {
    slot,
    cursor: slot.position,
    nextCursor,
    loopOrder,
  };
}

describe('SlotFillerService', () => {
  let channel: Channel;
  let lineup: {
    ensureLoopOrder: jest.Mock;
    nextSlot: jest.Mock;
  };
  let storyContract: {
    pickForSlot: jest.Mock;
    releaseHolds: jest.Mock;
    parkAfterScriptRejection: jest.Mock;
  };
  let scriptContract: { writeScript: jest.Mock };
  let voiceContract: { synthesizeScript: jest.Mock };
  let contentContract: { ensureCollected: jest.Mock };
  let channelRepo: {
    findOne: jest.Mock;
    nativeUpdate: jest.Mock;
  };
  let segmentRepo: { findOne: jest.Mock };
  let rotationRepo: { find: jest.Mock };
  let service: SlotFillerService;
  let lease: ReturnType<typeof makeLease>;

  beforeEach(() => {
    channel = new Channel('Rock', 'public', 'owner-1', 'chan-1');
    lineup = {
      ensureLoopOrder: jest.fn().mockResolvedValue([1]),
      nextSlot: jest.fn(),
    };
    storyContract = {
      pickForSlot: jest.fn(),
      releaseHolds: jest.fn().mockResolvedValue(undefined),
      parkAfterScriptRejection: jest.fn().mockResolvedValue(undefined),
    };
    scriptContract = { writeScript: jest.fn() };
    voiceContract = {
      synthesizeScript: jest.fn().mockResolvedValue(makeTalkData()),
    };
    contentContract = {
      ensureCollected: jest.fn().mockResolvedValue(undefined),
    };
    channelRepo = {
      findOne: jest.fn().mockResolvedValue(channel),
      nativeUpdate: jest.fn().mockResolvedValue(1),
    };
    segmentRepo = { findOne: jest.fn().mockResolvedValue(null) };
    rotationRepo = { find: jest.fn().mockResolvedValue([]) };

    storyContract.pickForSlot.mockResolvedValue({
      stories: [makeStory('story-1')],
    });
    scriptContract.writeScript.mockResolvedValue({
      kind: 'ready',
      remainingIssues: [],
      script: makeScript(),
    });

    service = new SlotFillerService(
      lineup as unknown as LineupService,
      storyContract as unknown as StoryContract,
      scriptContract,
      voiceContract,
      contentContract as unknown as ContentContract,
      channelRepo as never,
      segmentRepo as never,
      rotationRepo as never,
    );
    lease = makeLease();
  });

  function slotPickOf(slot: LineupSlotDto): SlotPick {
    return {
      id: slot.id,
      kind: slot.kind,
      storyCount: slot.storyCount,
      maxItemsPerSource: slot.maxItemsPerSource,
      sources: slot.sources,
    };
  }

  describe('no line-up or slots', () => {
    it('produces nothing when no slot is available', async () => {
      lineup.ensureLoopOrder.mockResolvedValue(null);
      lineup.nextSlot.mockResolvedValue(null);

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('no-lineup');
      expect(lineup.ensureLoopOrder).toHaveBeenCalledWith('chan-1');
      expect(lineup.nextSlot).toHaveBeenCalledWith('chan-1', null);
      expect(storyContract.pickForSlot).not.toHaveBeenCalled();
      expect(scriptContract.writeScript).not.toHaveBeenCalled();
      expect(voiceContract.synthesizeScript).not.toHaveBeenCalled();
      expect(storyContract.releaseHolds).not.toHaveBeenCalled();
    });
  });

  describe('loop order and cursor', () => {
    it('generates a missing loop order before the first pick', async () => {
      lineup.ensureLoopOrder.mockResolvedValue([2, 1]);
      lineup.nextSlot.mockResolvedValue(
        makeNextSlot(makeSlot({ id: 'slot-2', position: 2 }), null, [2, 1]),
      );

      await service.fillBlock('chan-1', lease);

      expect(lineup.ensureLoopOrder).toHaveBeenCalledWith('chan-1');
      expect(lineup.ensureLoopOrder.mock.invocationCallOrder[0]).toBeLessThan(
        lineup.nextSlot.mock.invocationCallOrder[0],
      );
      expect(lineup.nextSlot.mock.invocationCallOrder[0]).toBeLessThan(
        storyContract.pickForSlot.mock.invocationCallOrder[0],
      );
    });

    it('walks the local cursor and produces at most two talk slots per block', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1, kind: 'call_in' });
      const second = makeSlot({
        id: 'slot-2',
        position: 2,
        kind: 'news_roundup',
        storyCount: 2,
        sources: [
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ],
      });
      const third = makeSlot({ id: 'slot-3', position: 3, kind: 'call_in' });
      const fourth = makeSlot({ id: 'slot-4', position: 4, kind: 'call_in' });
      const byCursor = new Map<number, NextSlotResult>([
        [1, makeNextSlot(first, 2, [1, 2, 3, 4])],
        [2, makeNextSlot(second, 3, [1, 2, 3, 4])],
        [3, makeNextSlot(third, 4, [1, 2, 3, 4])],
        [4, makeNextSlot(fourth, null, [1, 2, 3, 4])],
      ]);
      lineup.nextSlot.mockImplementation(
        (_channelId: string, cursor: number | null) => {
          const key = cursor ?? 1;
          return Promise.resolve(byCursor.get(key) ?? null);
        },
      );
      const pickBySlot: Record<string, SlotPickResult> = {
        'slot-1': {
          stories: [makeStory('story-1')],
        },
        'slot-2': {
          stories: [
            makeStory('story-2', { kind: 'news_roundup' }),
            makeStory('story-3', { kind: 'news_roundup' }),
          ],
        },
      };
      storyContract.pickForSlot.mockImplementation(
        (input: { slot: SlotPick }) =>
          Promise.resolve(pickBySlot[input.slot.id] ?? { stories: [] }),
      );
      scriptContract.writeScript.mockImplementation(
        (request: ScriptRequest): Promise<ScriptOutcome> =>
          Promise.resolve({
            kind: 'ready',
            remainingIssues: [],
            script: makeScript({
              slotId: request.slot.id,
              kind: request.slot.kind,
              storyIds: request.stories.map((item) => item.id),
            }),
          }),
      );

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(2);
      expect(result.stopReason).toBe('max-talk-slots');
      expect(result.specs.map((spec) => spec.kind)).toEqual(['talk', 'talk']);
      expect(result.specs.map((spec) => spec.slotId)).toEqual([
        'slot-1',
        'slot-2',
      ]);
      expect(result.specs.map((spec) => spec.slotKind)).toEqual([
        'call_in',
        'news_roundup',
      ]);
      expect(result.specs.map((spec) => spec.slotPosition)).toEqual([1, 2]);
      expect(result.specs.map((spec) => ({ audioUrl: spec.audioUrl }))).toEqual(
        [{ audioUrl: 'audio/talk-1.mp3' }, { audioUrl: 'audio/talk-1.mp3' }],
      );

      expect(storyContract.pickForSlot).toHaveBeenNthCalledWith(1, {
        channelId: 'chan-1',
        slot: slotPickOf(first),
        holdToken: 'tok-1',
      });
      expect(storyContract.pickForSlot).toHaveBeenNthCalledWith(2, {
        channelId: 'chan-1',
        slot: slotPickOf(second),
        holdToken: 'tok-1',
      });
      expect(lineup.nextSlot).toHaveBeenCalledTimes(2);
      expect(lineup.nextSlot).toHaveBeenNthCalledWith(1, 'chan-1', null);
      expect(lineup.nextSlot).toHaveBeenNthCalledWith(2, 'chan-1', 2);
      expect(storyContract.releaseHolds).not.toHaveBeenCalled();
    });

    it('stops at the end of the loop without starting the next loop', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({
          stories: [makeStory('story-1')],
        })
        .mockResolvedValueOnce({
          stories: [makeStory('story-2')],
        });
      scriptContract.writeScript
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript(),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript({ storyIds: ['story-2'] }),
        });

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(2);
      expect(result.stopReason).toBe('loop-end');
      expect(lineup.nextSlot).toHaveBeenCalledTimes(2);
      expect(lineup.nextSlot).toHaveBeenNthCalledWith(1, 'chan-1', null);
      expect(lineup.nextSlot).toHaveBeenNthCalledWith(2, 'chan-1', 2);
    });

    it('stops after one slot at a one-slot loop end', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null, [1]));

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(1);
      expect(result.stopReason).toBe('loop-end');
      expect(lineup.nextSlot).toHaveBeenCalledTimes(1);
    });
  });

  describe('the script request and the ready talk segment', () => {
    it('maps a call-in slot to scalar pick and script fields and a ready talk spec', async () => {
      const slot = makeSlot({
        id: 'slot-1',
        position: 1,
        kind: 'call_in',
        durationSeconds: 870,
        storyCount: 1,
        focus: 'work culture',
        maxItemsPerSource: null,
        sources: [
          { kind: 'reddit', id: 'sub-1' },
          { kind: 'reddit', id: 'sub-2' },
        ],
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(slot, null));
      const story = makeStory('story-1');
      const script = makeScript({
        slotId: 'slot-1',
        kind: 'call_in',
        storyIds: ['story-1'],
        outline: VALID_OUTLINE,
      });
      storyContract.pickForSlot.mockResolvedValue({ stories: [story] });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'ready',
        remainingIssues: [],
        script,
      });
      voiceContract.synthesizeScript.mockResolvedValue(
        makeTalkData({
          filePath: 'audio/talk-custom.mp3',
          durationSeconds: 870,
        }),
      );

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.pickForSlot).toHaveBeenCalledWith({
        channelId: 'chan-1',
        slot: slotPickOf(slot),
        holdToken: 'tok-1',
      });
      expect(scriptContract.writeScript).toHaveBeenCalledWith({
        slot: {
          id: 'slot-1',
          kind: 'call_in',
          durationSeconds: 870,
          focus: 'work culture',
        },
        stories: [story],
        continuityDirective: expect.stringContaining(
          'first conversation',
        ) as string,
      });
      expect(voiceContract.synthesizeScript).toHaveBeenCalledWith(
        script,
        expect.stringMatching(/^audio\/talk-[A-Za-z0-9-]+\.mp3$/),
        expect.objectContaining({
          channelId: 'chan-1',
          rotationHints: [],
          deadlineAtEpochMs: expect.any(Number) as number,
        }) as object,
      );
      expect(result.specs).toEqual([
        {
          kind: 'talk',
          slotId: 'slot-1',
          slotKind: 'call_in',
          slotPosition: 1,
          storyIds: ['story-1'],
          audioUrl: 'audio/talk-custom.mp3',
          durationSeconds: 870,
          script: encodeScript(script),
          voiceCast: DEFAULT_VOICE_CAST,
          rotationHints: [],
        },
      ]);
      expect(storyContract.releaseHolds).not.toHaveBeenCalled();
    });

    it('omits an absent focus from the script brief', async () => {
      lineup.nextSlot.mockResolvedValue(
        makeNextSlot(makeSlot({ focus: null }), null),
      );

      await service.fillBlock('chan-1', lease);

      const firstCall = scriptContract.writeScript.mock.calls[0] as unknown[];
      const request = firstCall[0] as ScriptRequest;
      expect(request.slot).not.toHaveProperty('focus');
    });

    it('maps a news slot with multiple stories', async () => {
      const slot = makeSlot({
        id: 'slot-2',
        position: 2,
        kind: 'news_roundup',
        durationSeconds: 1200,
        storyCount: 2,
        focus: 'local politics',
        maxItemsPerSource: 1,
        sources: [
          { kind: 'rss', id: 'feed-1' },
          { kind: 'rss', id: 'feed-2' },
        ],
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(slot, null, [2]));
      const first = makeStory('story-1', { kind: 'news_roundup' });
      const second = makeStory('story-2', { kind: 'news_roundup' });
      const script = makeScript({
        slotId: 'slot-2',
        kind: 'news_roundup',
        storyIds: ['story-1', 'story-2'],
      });
      storyContract.pickForSlot.mockResolvedValue({
        stories: [first, second],
      });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'ready',
        remainingIssues: [],
        script,
      });

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.pickForSlot).toHaveBeenCalledWith({
        channelId: 'chan-1',
        slot: slotPickOf(slot),
        holdToken: 'tok-1',
      });
      expect(scriptContract.writeScript).toHaveBeenCalledWith({
        slot: {
          id: 'slot-2',
          kind: 'news_roundup',
          durationSeconds: 1200,
          focus: 'local politics',
        },
        stories: [first, second],
        continuityDirective: expect.stringContaining(
          'first conversation',
        ) as string,
      });
      expect(result.specs[0]).toMatchObject({
        kind: 'talk',
        slotId: 'slot-2',
        slotKind: 'news_roundup',
        slotPosition: 2,
        storyIds: ['story-1', 'story-2'],
      });
    });
  });

  describe('no approved story', () => {
    it('ensures sources are collected, requests story prep and stops', async () => {
      const slot = makeSlot({
        sources: [
          { kind: 'reddit', id: 'sub-1' },
          { kind: 'reddit', id: 'sub-2' },
        ],
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(slot, null));
      storyContract.pickForSlot.mockResolvedValue({ stories: [] });
      contentContract.ensureCollected
        .mockRejectedValueOnce(new Error('reddit down'))
        .mockResolvedValueOnce(undefined);

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('no-stories');
      expect(contentContract.ensureCollected).toHaveBeenNthCalledWith(1, {
        kind: 'reddit',
        id: 'sub-1',
      });
      expect(contentContract.ensureCollected).toHaveBeenNthCalledWith(2, {
        kind: 'reddit',
        id: 'sub-2',
      });
      expect(channelRepo.nativeUpdate).toHaveBeenCalledWith(
        { id: 'chan-1' },
        { storyRetryAt: expect.any(Date) as Date },
      );
      expect(scriptContract.writeScript).not.toHaveBeenCalled();
      expect(voiceContract.synthesizeScript).not.toHaveBeenCalled();
      expect(storyContract.releaseHolds).not.toHaveBeenCalled();
    });

    it('keeps an earlier ready spec when a later slot has no story', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({
        id: 'slot-2',
        position: 2,
        kind: 'news_roundup',
        sources: [{ kind: 'rss', id: 'feed-1' }],
      });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [] });

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(1);
      expect(result.specs[0].storyIds).toEqual(['story-1']);
      expect(result.stopReason).toBe('no-stories');
      expect(contentContract.ensureCollected).toHaveBeenCalledWith({
        kind: 'rss',
        id: 'feed-1',
      });
      expect(channelRepo.nativeUpdate).toHaveBeenCalledWith(
        { id: 'chan-1' },
        { storyRetryAt: expect.any(Date) as Date },
      );
    });
  });

  describe('script rejection', () => {
    it('parks the rejected story, continues the slot with a fresh pick and never calls audio for the rejected script', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      scriptContract.writeScript
        .mockResolvedValueOnce({
          kind: 'rejected',
          rejection: {
            cause: 'hard_validation',
            reason: 'missing STEP 4',
            slotId: 'slot-1',
            storyIds: ['story-1'],
          },
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript({ storyIds: ['story-2'] }),
        });

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.parkAfterScriptRejection).toHaveBeenCalledWith(
        ['story-1'],
        'tok-1',
      );
      expect(storyContract.releaseHolds).not.toHaveBeenCalled();
      expect(scriptContract.writeScript).toHaveBeenCalledTimes(2);
      expect(voiceContract.synthesizeScript).toHaveBeenCalledTimes(1);
      expect(result.specs).toHaveLength(1);
      expect(result.specs[0].storyIds).toEqual(['story-2']);
      expect(lineup.nextSlot).toHaveBeenCalledTimes(1);
    });

    it('parks only the named story and releases the other held stories for a news rejection', async () => {
      const news = makeSlot({
        id: 'slot-1',
        position: 1,
        kind: 'news_roundup',
        storyCount: 2,
        sources: [{ kind: 'rss', id: 'feed-1' }],
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(news, null));
      storyContract.pickForSlot
        .mockResolvedValueOnce({
          stories: [
            makeStory('story-1', { kind: 'news_roundup' }),
            makeStory('story-2', { kind: 'news_roundup' }),
          ],
        })
        .mockResolvedValueOnce({ stories: [] });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'rejected',
        rejection: {
          cause: 'hard_validation',
          reason: 'bad line',
          slotId: 'slot-1',
          storyIds: ['story-1', 'story-2'],
          storyId: 'story-1',
        },
      });

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.parkAfterScriptRejection).toHaveBeenCalledWith(
        ['story-1'],
        'tok-1',
      );
      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-2'],
        holdToken: 'tok-1',
      });
      expect(result.specs).toEqual([]);
    });

    it('stops after the per-run rejection cap', async () => {
      lineup.nextSlot.mockResolvedValue(
        makeNextSlot(makeSlot(), null, [1, 2, 3, 4]),
      );
      let pickCount = 0;
      storyContract.pickForSlot.mockImplementation(() => {
        pickCount += 1;
        return Promise.resolve({
          stories: [makeStory(`story-${pickCount}`)],
        });
      });
      scriptContract.writeScript.mockImplementation(
        (request: ScriptRequest): Promise<ScriptOutcome> =>
          Promise.resolve({
            kind: 'rejected',
            rejection: {
              cause: 'hard_validation',
              reason: 'still bad',
              slotId: request.slot.id,
              storyIds: request.stories.map((item) => item.id),
            },
          }),
      );

      const result = await service.fillBlock('chan-1', lease);

      expect(MAX_SCRIPT_REJECTIONS_PER_RUN).toBe(2);
      expect(scriptContract.writeScript).toHaveBeenCalledTimes(2);
      expect(storyContract.pickForSlot).toHaveBeenCalledTimes(2);
      expect(storyContract.parkAfterScriptRejection).toHaveBeenCalledTimes(2);
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('rejection-cap');
    });

    it('does not retry a story rejected earlier in the same run', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      storyContract.pickForSlot.mockResolvedValue({
        stories: [makeStory('story-1')],
      });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'rejected',
        rejection: {
          cause: 'hard_validation',
          reason: 'bad',
          slotId: 'slot-1',
          storyIds: ['story-1'],
        },
      });

      const result = await service.fillBlock('chan-1', lease);

      expect(scriptContract.writeScript).toHaveBeenCalledTimes(1);
      expect(storyContract.parkAfterScriptRejection).toHaveBeenCalledTimes(1);
      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1'],
        holdToken: 'tok-1',
      });
      expect(voiceContract.synthesizeScript).not.toHaveBeenCalled();
      expect(result.specs).toEqual([]);
    });

    it('releases the current pick holds when parking fails', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      storyContract.parkAfterScriptRejection.mockRejectedValue(
        new Error('database down'),
      );
      scriptContract.writeScript.mockResolvedValue({
        kind: 'rejected',
        rejection: {
          cause: 'hard_validation',
          reason: 'bad',
          slotId: 'slot-1',
          storyIds: ['story-1'],
        },
      });

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1'],
        holdToken: 'tok-1',
      });
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('failed');
    });
  });

  describe('claim and production failures', () => {
    it('releases all block holds and stops when the claim is lost before synthesis', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockImplementationOnce(() => {
          lease.setLost(true);
          return Promise.resolve({ stories: [makeStory('story-2')] });
        });

      const result = await service.fillBlock('chan-1', lease);

      expect(scriptContract.writeScript).toHaveBeenCalledTimes(1);
      expect(voiceContract.synthesizeScript).toHaveBeenCalledTimes(1);
      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1', 'story-2'],
        holdToken: 'tok-1',
      });
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('claim-lost');
    });

    it('releases all block holds and stops when the claim is lost after synthesis', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      voiceContract.synthesizeScript
        .mockImplementationOnce(() => Promise.resolve(makeTalkData()))
        .mockImplementationOnce(() => {
          lease.setLost(true);
          return Promise.resolve(makeTalkData());
        });

      const result = await service.fillBlock('chan-1', lease);

      expect(scriptContract.writeScript).toHaveBeenCalledTimes(2);
      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1', 'story-2'],
        holdToken: 'tok-1',
      });
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('claim-lost');
    });

    it('releases all block holds and discards accepted specs when voice synthesis fails', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      scriptContract.writeScript.mockImplementation(
        (request: ScriptRequest): Promise<ScriptOutcome> =>
          Promise.resolve({
            kind: 'ready',
            remainingIssues: [],
            script: makeScript({
              slotId: request.slot.id,
              storyIds: request.stories.map((item) => item.id),
            }),
          }),
      );
      voiceContract.synthesizeScript
        .mockResolvedValueOnce(makeTalkData())
        .mockRejectedValueOnce(new Error('voice service down'));

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1', 'story-2'],
        holdToken: 'tok-1',
      });
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('failed');
    });

    it('releases holds and stops when the script writer throws', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      scriptContract.writeScript.mockRejectedValue(
        new Error('provider outage'),
      );

      const result = await service.fillBlock('chan-1', lease);

      expect(storyContract.releaseHolds).toHaveBeenCalledWith({
        storyIds: ['story-1'],
        holdToken: 'tok-1',
      });
      expect(voiceContract.synthesizeScript).not.toHaveBeenCalled();
      expect(result.specs).toEqual([]);
      expect(result.stopReason).toBe('failed');
    });
  });

  describe('voice rotation hints', () => {
    it('reads the committed channel predecessor and chains the second slot cast', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      scriptContract.writeScript
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript(),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript({ slotId: 'slot-2', storyIds: ['story-2'] }),
        });
      rotationRepo.find.mockResolvedValue([
        new ChannelVoiceRotation(
          'chan-1',
          'Caller',
          'caller-one',
          'test-catalog-v1',
        ),
      ]);
      const cast = (voiceId: string) => ({
        voiceCatalogVersion: 'test-catalog-v1',
        assignments: DEFAULT_VOICE_CAST.assignments.map((entry) =>
          entry.rotating ? { ...entry, voiceId } : entry,
        ),
      });
      voiceContract.synthesizeScript
        .mockResolvedValueOnce(makeTalkData({ voiceCast: cast('caller-two') }))
        .mockResolvedValueOnce(
          makeTalkData({ voiceCast: cast('caller-three') }),
        );

      await service.fillBlock('chan-1', lease);

      expect(voiceContract.synthesizeScript).toHaveBeenCalledTimes(2);
      const calls = voiceContract.synthesizeScript.mock.calls as unknown as [
        unknown,
        unknown,
        { rotationHints: unknown },
      ][];
      expect(calls[0][2].rotationHints).toEqual([
        {
          speaker: 'Caller',
          afterVoiceId: 'caller-one',
          afterVoiceCatalogVersion: 'test-catalog-v1',
        },
      ]);
      expect(calls[1][2].rotationHints).toEqual([
        {
          speaker: 'Caller',
          afterVoiceId: 'caller-two',
          afterVoiceCatalogVersion: 'test-catalog-v1',
        },
      ]);
    });
  });

  describe('continuity', () => {
    it('picks up the thread of the last talk segment outline', async () => {
      segmentRepo.findOne.mockResolvedValue({
        type: 'talk',
        script: encodeScript(
          makeScript({ outline: '## STEP 4: VERDICT\n' + VALID_OUTLINE }),
        ),
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));

      await service.fillBlock('chan-1', lease);

      expect(scriptContract.writeScript).toHaveBeenCalledWith(
        expect.objectContaining({
          continuityDirective: expect.stringContaining(
            '## STEP 4: VERDICT',
          ) as string,
        }),
      );
    });

    it('writes the second slot of a block after the first slot outline', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1 });
      const second = makeSlot({ id: 'slot-2', position: 2 });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      scriptContract.writeScript
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript({ outline: '## FIRST OUTLINE\n' + VALID_OUTLINE }),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          remainingIssues: [],
          script: makeScript({
            slotId: 'slot-2',
            storyIds: ['story-2'],
            outline: '## SECOND OUTLINE\n' + VALID_OUTLINE,
          }),
        });

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(2);
      expect(scriptContract.writeScript).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          continuityDirective: expect.stringContaining(
            '## FIRST OUTLINE',
          ) as string,
        }),
      );
    });

    it('welcomes listeners back after a non-talk segment', async () => {
      segmentRepo.findOne.mockResolvedValue({ type: 'music', script: null });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));

      await service.fillBlock('chan-1', lease);

      expect(scriptContract.writeScript).toHaveBeenCalledWith(
        expect.objectContaining({
          continuityDirective: expect.stringContaining(
            'Welcome them back',
          ) as string,
        }),
      );
    });
  });
});
