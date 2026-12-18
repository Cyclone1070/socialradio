import 'reflect-metadata';
import type { EntityManager } from '@mikro-orm/postgresql';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import { StoryService } from './story.service';
import type { StoryPrepService } from './story-prep.service';
import {
  StoryGateOutageError,
  type StoryGateService,
} from './story-gate.service';
import type { StoryPickerService } from './story-picker.service';
import type { StoryCleanupService } from './story-cleanup.service';
import {
  StoryClaimOwnershipGuard,
  StoryClaimLostError,
} from './story-claim.guard';
import type {
  CommitAiredInput,
  PickForSlotInput,
  PrepareStoriesInput,
  ReleaseHoldsInput,
} from './story.contract';
import type {
  RedditStoryItemPayload,
  SlotPick,
  StoryData,
  StoryGateReasonCode,
  StoryItemData,
  StoryItemPayload,
  StoryKind,
  StoryStatus,
} from './types/story.types';

const CHANNEL = 'channel-1';
const NOW = new Date('2026-12-17T12:00:00.000Z');
const USE_BY = new Date('2026-12-18T12:00:00.000Z');

function redditPayload(): RedditStoryItemPayload {
  return {
    postKind: 'text',
    body: 'Complete post body for list mapping.',
    comments: [
      {
        id: 'comment-1',
        redditId: 'rc-1',
        author: 'commenter',
        body: 'Complete first comment.',
        score: 3,
        publishedAt: '2026-12-16T10:00:00.000Z',
        parentRedditId: null,
        isOp: false,
      },
    ],
    linkSnapshot: null,
    media: [],
  };
}

interface StoryFixtureOptions {
  id: string;
  channelId?: string;
  kind?: StoryKind;
  status?: StoryStatus;
  title?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

function makeStory(options: StoryFixtureOptions): Story {
  const createdAt = options.createdAt ?? NOW;
  const updatedAt = options.updatedAt ?? createdAt;
  const story = new Story(
    options.channelId ?? CHANNEL,
    options.kind ?? 'call_in',
    options.status ?? 'approved',
    options.title ?? 'A considered story title',
    USE_BY,
    options.id,
    createdAt,
    updatedAt,
  );
  story.materialVersion = 2;
  story.gatedVersion = 2;
  story.gateAttempts = 3;
  story.qualityScore = 78;
  story.qualityVerdict = 'good';
  story.qualityReason = 'clear stakes and concrete details';
  story.qualityReasonCodes = ['clear_stakes', 'recent'];
  story.reporterSuitable = true;
  story.gatePromptVersion = 'story-gate-v1';
  story.gatedAt = new Date('2026-12-17T09:00:00.000Z');
  story.parkedReason = null;
  story.heldBySlotId = null;
  story.heldByClaimId = null;
  story.heldAt = null;
  story.reporterPiece = false;
  story.airedSegmentId = null;
  story.airedAt = null;
  story.cooldownUntil = null;
  story.scriptRejectionCount = 1;
  return story;
}

interface ItemFixtureOptions {
  id: string;
  channelId?: string;
  storyId: string;
  position: number;
  itemId?: string;
  publishedAt?: Date;
  addedAt?: Date;
}

function makeItem(options: ItemFixtureOptions): StoryItem {
  const publishedAt =
    options.publishedAt ?? new Date('2026-12-16T08:00:00.000Z');
  const addedAt = options.addedAt ?? new Date('2026-12-17T08:00:00.000Z');
  const item = new StoryItem(
    options.channelId ?? CHANNEL,
    options.storyId,
    'reddit_post',
    options.itemId ?? 'item-' + options.id,
    'reddit',
    'source-1',
    'r/programming',
    'Collected post title',
    'https://www.reddit.com/r/programming/comments/abc/post/',
    publishedAt,
    redditPayload(),
    options.position,
    options.id,
    addedAt,
  );
  item.author = 'post-author';
  item.score = 42;
  item.suppressed = false;
  return item;
}

describe('StoryService', () => {
  const prep = { prepareStories: jest.fn() };
  const gate = { gateDueStories: jest.fn() };
  const picker = {
    pickForSlot: jest.fn(),
    releaseHolds: jest.fn(),
    commitAired: jest.fn(),
    parkAfterScriptRejection: jest.fn(),
  };
  const cleanup = { sweep: jest.fn() };
  const storyRepo = { find: jest.fn() };
  const storyItemRepo = { find: jest.fn() };
  let service: StoryService;

  beforeEach(() => {
    jest.clearAllMocks();
    prep.prepareStories.mockResolvedValue(undefined);
    gate.gateDueStories.mockResolvedValue({
      due: 0,
      approved: 0,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 0,
    });
    picker.pickForSlot.mockResolvedValue({ stories: [] });
    picker.releaseHolds.mockResolvedValue(undefined);
    picker.commitAired.mockResolvedValue(undefined);
    picker.parkAfterScriptRejection.mockResolvedValue(undefined);
    cleanup.sweep.mockResolvedValue({
      parkedStale: 0,
      releasedHeldMissingSlot: 0,
      parkedHeldMissingSlotStale: 0,
      purgedStoryItems: 0,
      purgedAiredStories: 0,
    });
    storyRepo.find.mockResolvedValue([]);
    storyItemRepo.find.mockResolvedValue([]);
    service = new StoryService(
      prep as unknown as StoryPrepService,
      gate as unknown as StoryGateService,
      picker as unknown as StoryPickerService,
      cleanup as unknown as StoryCleanupService,
      storyRepo as never,
      storyItemRepo as never,
    );
  });

  describe('prepareStories', () => {
    const input: PrepareStoriesInput = {
      channelId: CHANNEL,
      sources: [{ kind: 'reddit', id: 'sub-1' }],
    };

    it('groups stories before gating the channel and passes the clock', async () => {
      const events: string[] = [];
      prep.prepareStories.mockImplementation(() => {
        events.push('prepare');
        return Promise.resolve(undefined);
      });
      gate.gateDueStories.mockImplementation(() => {
        events.push('gate');
        return Promise.resolve({
          due: 0,
          approved: 0,
          gateFailed: 0,
          precheckFailed: 0,
          skipped: 0,
        });
      });

      await service.prepareStories(input, NOW);

      expect(events).toEqual(['prepare', 'gate']);
      expect(prep.prepareStories).toHaveBeenCalledWith(input, NOW);
      expect(gate.gateDueStories).toHaveBeenCalledWith(CHANNEL, NOW);
    });

    it('propagates a gate outage to the caller', async () => {
      const outage = new StoryGateOutageError('gate provider down', {
        retryAfterSeconds: 120,
        attempts: 2,
        storyId: 'story-1',
      });
      gate.gateDueStories.mockRejectedValue(outage);

      await expect(service.prepareStories(input, NOW)).rejects.toBe(outage);

      expect(prep.prepareStories).toHaveBeenCalledWith(input, NOW);
      expect(gate.gateDueStories).toHaveBeenCalledWith(CHANNEL, NOW);
    });

    it('does not gate when grouping throws', async () => {
      const failure = new Error('grouping failed');
      prep.prepareStories.mockRejectedValue(failure);

      await expect(service.prepareStories(input, NOW)).rejects.toBe(failure);

      expect(gate.gateDueStories).not.toHaveBeenCalled();
    });

    it('forwards the ownership guard to gating', async () => {
      const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(true));
      const guarded = { ...input, claimGuard: guard };

      await service.prepareStories(guarded, NOW);

      expect(prep.prepareStories).toHaveBeenCalledWith(guarded, NOW);
      expect(gate.gateDueStories).toHaveBeenCalledWith(CHANNEL, NOW, guard);
    });

    it('does not gate when the claim is lost after grouping', async () => {
      let held = true;
      const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
      prep.prepareStories.mockImplementation(() => {
        held = false;
        return Promise.resolve(undefined);
      });
      const guarded = { ...input, claimGuard: guard };

      await expect(service.prepareStories(guarded, NOW)).rejects.toBeInstanceOf(
        StoryClaimLostError,
      );

      expect(gate.gateDueStories).not.toHaveBeenCalled();
    });
  });

  describe('picker delegation', () => {
    const slot: SlotPick = {
      id: 'slot-1',
      kind: 'call_in',
      storyCount: 1,
      maxItemsPerSource: null,
      allowFieldReporter: false,
      sources: [{ kind: 'reddit', id: 'sub-1' }],
    };

    it('delegates pickForSlot and returns the picker result', async () => {
      const input: PickForSlotInput = {
        channelId: CHANNEL,
        slot,
        holdToken: 'hold-1',
      };
      const picked = { stories: [], reporterStoryId: 'story-1' };
      picker.pickForSlot.mockResolvedValue(picked);

      await expect(service.pickForSlot(input)).resolves.toBe(picked);
      expect(picker.pickForSlot).toHaveBeenCalledWith(input);
    });

    it('delegates releaseHolds with the claim input', async () => {
      const input: ReleaseHoldsInput = {
        storyIds: ['story-1', 'story-2'],
        holdToken: 'hold-1',
      };

      await expect(service.releaseHolds(input)).resolves.toBeUndefined();
      expect(picker.releaseHolds).toHaveBeenCalledWith(input);
    });

    it('passes the caller EntityManager through commitAired', async () => {
      const input: CommitAiredInput = {
        channelId: CHANNEL,
        segmentId: 'segment-1',
        holdToken: 'hold-1',
        stories: [{ storyId: 'story-1', reporterPiece: false }],
      };
      const em = { marker: 'caller-em' } as unknown as EntityManager;

      await expect(service.commitAired(input, em)).resolves.toBeUndefined();
      expect(picker.commitAired).toHaveBeenCalledWith(input, em);
    });

    it('delegates parkAfterScriptRejection with the hold token and clock', async () => {
      await expect(
        service.parkAfterScriptRejection(['story-1', 'story-2'], 'hold-1', NOW),
      ).resolves.toBeUndefined();

      expect(picker.parkAfterScriptRejection).toHaveBeenCalledWith(
        ['story-1', 'story-2'],
        'hold-1',
        NOW,
      );
    });

    it('delegates sweep to cleanup with the clock and resolves void', async () => {
      await expect(service.sweep(NOW)).resolves.toBeUndefined();
      expect(cleanup.sweep).toHaveBeenCalledWith(NOW);
    });
  });

  describe('listStories', () => {
    it('maps stories and their items, sorted newest first and by item position', async () => {
      const older = makeStory({
        id: 'story-older',
        createdAt: new Date('2026-12-16T10:00:00.000Z'),
        updatedAt: new Date('2026-12-16T11:00:00.000Z'),
      });
      const newer = makeStory({
        id: 'story-newer',
        createdAt: new Date('2026-12-17T10:00:00.000Z'),
        updatedAt: new Date('2026-12-17T11:00:00.000Z'),
      });
      const late = makeItem({
        id: 'item-late',
        storyId: 'story-newer',
        position: 1,
        addedAt: new Date('2026-12-17T09:02:00.000Z'),
      });
      const early = makeItem({
        id: 'item-early',
        storyId: 'story-newer',
        position: 0,
        addedAt: new Date('2026-12-17T09:01:00.000Z'),
      });
      const olderItem = makeItem({
        id: 'item-older',
        storyId: 'story-older',
        position: 0,
      });
      storyRepo.find.mockResolvedValue([older, newer]);
      storyItemRepo.find.mockResolvedValue([late, early, olderItem]);

      const result = await service.listStories(CHANNEL, {});

      expect(storyRepo.find).toHaveBeenCalledWith(
        { channelId: CHANNEL },
        { orderBy: { createdAt: 'desc', id: 'asc' } },
      );
      expect(storyItemRepo.find).toHaveBeenCalledWith(
        {
          storyId: { $in: ['story-newer', 'story-older'] },
          channelId: CHANNEL,
        },
        { orderBy: { position: 'asc', id: 'asc' } },
      );
      expect(result.map((entry) => entry.story.id)).toEqual([
        'story-newer',
        'story-older',
      ]);
      expect(result[0].items.map((item) => item.id)).toEqual([
        'item-early',
        'item-late',
      ]);
      expect(result[1].items.map((item) => item.id)).toEqual(['item-older']);

      const expectedStory: StoryData = {
        id: 'story-newer',
        channelId: CHANNEL,
        kind: 'call_in',
        status: 'approved',
        title: 'A considered story title',
        materialVersion: 2,
        gatedVersion: 2,
        gateAttempts: 3,
        qualityScore: 78,
        qualityVerdict: 'good',
        qualityReason: 'clear stakes and concrete details',
        qualityReasonCodes: ['clear_stakes', 'recent'],
        reporterSuitable: true,
        gatePromptVersion: 'story-gate-v1',
        gatedAt: new Date('2026-12-17T09:00:00.000Z'),
        useByAt: USE_BY,
        parkedReason: null,
        heldBySlotId: null,
        heldByClaimId: null,
        heldAt: null,
        reporterPiece: false,
        airedSegmentId: null,
        airedAt: null,
        cooldownUntil: null,
        scriptRejectionCount: 1,
        createdAt: new Date('2026-12-17T10:00:00.000Z'),
        updatedAt: new Date('2026-12-17T11:00:00.000Z'),
      };
      expect(result[0].story).toEqual(expectedStory);

      const expectedItem: StoryItemData = {
        id: 'item-early',
        channelId: CHANNEL,
        storyId: 'story-newer',
        itemKind: 'reddit_post',
        itemId: 'item-item-early',
        sourceKind: 'reddit',
        sourceId: 'source-1',
        sourceName: 'r/programming',
        title: 'Collected post title',
        url: 'https://www.reddit.com/r/programming/comments/abc/post/',
        author: 'post-author',
        score: 42,
        publishedAt: new Date('2026-12-16T08:00:00.000Z'),
        payload: redditPayload(),
        suppressed: false,
        position: 0,
        addedAt: new Date('2026-12-17T09:01:00.000Z'),
      };
      expect(result[0].items[0]).toEqual(expectedItem);

      const mappedCodes = result[0].story
        .qualityReasonCodes as StoryGateReasonCode[];
      mappedCodes.push('clear');
      expect(newer.qualityReasonCodes).toEqual(['clear_stakes', 'recent']);
      const mappedUseBy = result[0].story.useByAt;
      mappedUseBy.setUTCFullYear(1999);
      expect(newer.useByAt).toEqual(USE_BY);
      const mappedPayload = result[0].items[0].payload as StoryItemPayload & {
        body?: string;
      };
      mappedPayload.body = 'mutated';
      const storedPayload = early.payload as RedditStoryItemPayload;
      expect(storedPayload.body).toBe('Complete post body for list mapping.');
    });

    it('passes status and kind filters to the story query', async () => {
      const approvedCallIn = makeStory({
        id: 'approved-call-in',
        status: 'approved',
        kind: 'call_in',
      });
      const openCallIn = makeStory({
        id: 'open-call-in',
        status: 'open',
        kind: 'call_in',
      });
      const approvedNews = makeStory({
        id: 'approved-news',
        status: 'approved',
        kind: 'news_roundup',
      });
      const otherChannel = makeStory({
        id: 'other-channel',
        channelId: 'channel-2',
      });
      storyRepo.find.mockImplementation((where: Record<string, unknown>) =>
        Promise.resolve(
          [approvedCallIn, openCallIn, approvedNews, otherChannel].filter(
            (story) =>
              story.channelId === where.channelId &&
              (where.status === undefined || story.status === where.status) &&
              (where.kind === undefined || story.kind === where.kind),
          ),
        ),
      );
      storyItemRepo.find.mockImplementation(
        (where: { storyId: { $in: string[] }; channelId: string }) =>
          Promise.resolve(
            [
              makeItem({
                id: 'item-a',
                storyId: 'approved-call-in',
                position: 0,
              }),
              makeItem({ id: 'item-b', storyId: 'approved-news', position: 0 }),
            ].filter(
              (item) =>
                item.channelId === where.channelId &&
                where.storyId.$in.includes(item.storyId),
            ),
          ),
      );

      const result = await service.listStories(CHANNEL, {
        status: 'approved',
        kind: 'call_in',
      });

      expect(storyRepo.find).toHaveBeenCalledWith(
        { channelId: CHANNEL, status: 'approved', kind: 'call_in' },
        { orderBy: { createdAt: 'desc', id: 'asc' } },
      );
      expect(result.map((entry) => entry.story.id)).toEqual([
        'approved-call-in',
      ]);
      expect(result[0].items.map((item) => item.id)).toEqual(['item-a']);
    });

    it('returns an empty list without loading items for an empty channel', async () => {
      storyRepo.find.mockResolvedValue([]);

      const result = await service.listStories(CHANNEL, {});

      expect(result).toEqual([]);
      expect(storyRepo.find).toHaveBeenCalledWith(
        { channelId: CHANNEL },
        { orderBy: { createdAt: 'desc', id: 'asc' } },
      );
      expect(storyItemRepo.find).not.toHaveBeenCalled();
    });
  });
});
