import 'reflect-metadata';
import { Channel } from './entities/channel.entity';
import { LineupService, type NextSlotResult } from './lineup.service';
import { StoryContract } from '../story/story.contract';
import type {
  SlotPick,
  SlotPickResult,
  StoryMaterial,
} from '../story/types/story.types';
import type {
  ScriptData,
  ScriptOutcome,
  ScriptRequest,
} from '../script/types/script.types';
import type { TalkData } from '../voice/types/audio.types';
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
    allowFieldReporter: false,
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

function makeScript(overrides: Partial<ScriptData> = {}): ScriptData {
  return {
    slotId: 'slot-1',
    kind: 'call_in',
    storyIds: ['story-1'],
    turns: [{ speaker: 'Nina', text: 'Hello there.' }],
    outline: 'OUTLINE',
    ...overrides,
  };
}

function makeTalkData(overrides: Partial<TalkData> = {}): TalkData {
  return {
    filePath: 'audio/talk-1.mp3',
    durationSeconds: 900,
    storyIds: ['story-1'],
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

    storyContract.pickForSlot.mockResolvedValue({
      stories: [makeStory('story-1')],
    });
    scriptContract.writeScript.mockResolvedValue({
      kind: 'ready',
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
    );
    lease = makeLease();
  });

  function slotPickOf(slot: LineupSlotDto): SlotPick {
    return {
      id: slot.id,
      kind: slot.kind,
      storyCount: slot.storyCount,
      maxItemsPerSource: slot.maxItemsPerSource,
      allowFieldReporter: slot.allowFieldReporter,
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
        allowFieldReporter: true,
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
          script: makeScript(),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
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
        allowFieldReporter: false,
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
        outline: '## STEP 1',
        turns: [{ speaker: 'Nina', text: 'Welcome.' }],
      });
      storyContract.pickForSlot.mockResolvedValue({ stories: [story] });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'ready',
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
          allowFieldReporter: false,
        },
        stories: [story],
        continuityDirective: expect.stringContaining(
          'first conversation',
        ) as string,
      });
      const firstCall = scriptContract.writeScript.mock.calls[0] as unknown[];
      expect(firstCall[0]).not.toHaveProperty('reporterStoryId');
      expect(voiceContract.synthesizeScript).toHaveBeenCalledWith(
        script,
        expect.stringMatching(/^audio\/talk-[A-Za-z0-9-]+\.mp3$/),
        { reporterVoiceId: null },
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
          script: script.turns,
          outline: '## STEP 1',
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

    it('maps a news slot with multiple stories, the reporter story and the field-reporter flag', async () => {
      const slot = makeSlot({
        id: 'slot-2',
        position: 2,
        kind: 'news_roundup',
        durationSeconds: 1200,
        storyCount: 2,
        focus: 'local politics',
        allowFieldReporter: true,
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
        reporterStoryId: 'story-2',
      });
      storyContract.pickForSlot.mockResolvedValue({
        stories: [first, second],
        reporterStoryId: 'story-2',
      });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'ready',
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
          allowFieldReporter: true,
        },
        stories: [first, second],
        reporterStoryId: 'story-2',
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
        reporterStoryId: 'story-2',
      });
    });

    it('passes an existing reporter voice to synthesis and persists a returned one guarded by the claim', async () => {
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      const script = makeScript({ reporterStoryId: undefined });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'ready',
        script,
      });
      voiceContract.synthesizeScript.mockResolvedValue(
        makeTalkData({ reporterVoiceId: 'reporter-voice-1' }),
      );

      await service.fillBlock('chan-1', lease);

      expect(voiceContract.synthesizeScript).toHaveBeenCalledWith(
        script,
        expect.any(String),
        { reporterVoiceId: null },
      );
      expect(channelRepo.nativeUpdate).toHaveBeenCalledWith(
        {
          id: 'chan-1',
          bufferClaimId: 'tok-1',
          reporterVoiceId: null,
        },
        { reporterVoiceId: 'reporter-voice-1' },
      );
    });

    it('uses the stored reporter voice and does not try to persist another', async () => {
      channel.reporterVoiceId = 'existing-voice';
      lineup.nextSlot.mockResolvedValue(makeNextSlot(makeSlot(), null));
      voiceContract.synthesizeScript.mockResolvedValue(
        makeTalkData({ reporterVoiceId: 'other-voice' }),
      );

      await service.fillBlock('chan-1', lease);

      expect(voiceContract.synthesizeScript).toHaveBeenCalledWith(
        expect.any(Object),
        expect.any(String),
        { reporterVoiceId: 'existing-voice' },
      );
      expect(channelRepo.nativeUpdate).not.toHaveBeenCalledWith(
        expect.objectContaining({ reporterVoiceId: null }),
        expect.anything(),
      );
    });

    it('passes a reporter voice returned in the first slot to the second slot in the block', async () => {
      const first = makeSlot({ id: 'slot-1', position: 1, kind: 'call_in' });
      const second = makeSlot({
        id: 'slot-2',
        position: 2,
        kind: 'news_roundup',
        storyCount: 1,
        allowFieldReporter: true,
        sources: [{ kind: 'rss', id: 'feed-1' }],
      });
      lineup.nextSlot
        .mockResolvedValueOnce(makeNextSlot(first, 2, [1, 2]))
        .mockResolvedValueOnce(makeNextSlot(second, null, [1, 2]));
      storyContract.pickForSlot
        .mockResolvedValueOnce({ stories: [makeStory('story-1')] })
        .mockResolvedValueOnce({ stories: [makeStory('story-2')] });
      scriptContract.writeScript
        .mockResolvedValueOnce({
          kind: 'ready',
          script: makeScript(),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          script: makeScript({
            slotId: 'slot-2',
            kind: 'news_roundup',
            storyIds: ['story-2'],
          }),
        });
      voiceContract.synthesizeScript
        .mockResolvedValueOnce(
          makeTalkData({ reporterVoiceId: 'reporter-voice-1' }),
        )
        .mockResolvedValueOnce(makeTalkData());

      const result = await service.fillBlock('chan-1', lease);

      expect(result.specs).toHaveLength(2);
      expect(voiceContract.synthesizeScript).toHaveBeenNthCalledWith(
        1,
        expect.any(Object),
        expect.any(String),
        { reporterVoiceId: null },
      );
      expect(voiceContract.synthesizeScript).toHaveBeenNthCalledWith(
        2,
        expect.any(Object),
        expect.any(String),
        { reporterVoiceId: 'reporter-voice-1' },
      );
      expect(channelRepo.nativeUpdate).toHaveBeenCalledTimes(1);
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
            reason: 'missing STEP 4',
            slotId: 'slot-1',
            storyIds: ['story-1'],
          },
        })
        .mockResolvedValueOnce({
          kind: 'ready',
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
        allowFieldReporter: true,
        sources: [{ kind: 'rss', id: 'feed-1' }],
      });
      lineup.nextSlot.mockResolvedValue(makeNextSlot(news, null));
      storyContract.pickForSlot
        .mockResolvedValueOnce({
          stories: [
            makeStory('story-1', { kind: 'news_roundup' }),
            makeStory('story-2', { kind: 'news_roundup' }),
          ],
          reporterStoryId: 'story-2',
        })
        .mockResolvedValueOnce({ stories: [] });
      scriptContract.writeScript.mockResolvedValue({
        kind: 'rejected',
        rejection: {
          reason: 'bad reporter line',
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

  describe('continuity', () => {
    it('picks up the thread of the last talk segment outline', async () => {
      segmentRepo.findOne.mockResolvedValue({
        type: 'talk',
        outline: '## STEP 4: VERDICT',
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
          script: makeScript({ outline: '## FIRST OUTLINE' }),
        })
        .mockResolvedValueOnce({
          kind: 'ready',
          script: makeScript({
            slotId: 'slot-2',
            storyIds: ['story-2'],
            outline: '## SECOND OUTLINE',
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
      segmentRepo.findOne.mockResolvedValue({ type: 'music', outline: null });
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
