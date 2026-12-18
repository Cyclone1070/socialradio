import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import {
  GATE_DECISION_CLIENT,
  type GateDecisionRequest,
  type GateDecisionResponse,
} from '../infrastructure/decisions/gate-decision.client';
import type { LinkSnapshot } from '../content/types/link-snapshot.types';
import type { PostMediaData } from '../content/types/post-media.types';
import {
  type RedditStoryItemPayload,
  type RssStoryItemPayload,
  type StoryItemComment,
  type StoryKind,
  type StoryStatus,
} from './types/story.types';
import {
  NEWS_FIELD_REPORTER_QUESTION,
  STORY_GATE_PROMPT_VERSION,
} from './prompts/story-gate.prompt';
import { storyGateRetryDelaySeconds } from './story.constants';
import { StoryGateOutageError, StoryGateService } from './story-gate.service';
import {
  StoryClaimOwnershipGuard,
  StoryClaimLostError,
} from './story-claim.guard';

const CHANNEL = 'channel-1';
const NOW = new Date('2026-12-17T12:00:00.000Z');
const FUTURE = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
const CALL_IN_TITLE = 'A considered call-in story title';
const NEWS_TITLE = 'A considered news roundup story title';
const POST_TITLE = 'A collected Reddit post title';
const RSS_TITLE = 'A collected RSS article title';
const POST_URL = 'https://www.reddit.com/r/programming/comments/abc/post/';
const RSS_URL = 'https://example.com/news/story';
const POST_PUBLISHED = new Date('2026-12-16T09:00:00.000Z');
const RSS_PUBLISHED = new Date('2026-12-16T08:00:00.000Z');
const DEFAULT_POST_BODY =
  'The post gives real stakes, concrete details and a clear dilemma. '.repeat(
    12,
  );
const DEFAULT_SNAPSHOT_TEXT =
  'The complete snapshot adds linked text detail. '.repeat(20);
const DEFAULT_MEDIA_PATH = 'media/call-in-photo.jpg';
const DEFAULT_MEDIA_SHA = 'a'.repeat(64);
const COMMENT_ONE = 'First long enough comment for the call-in material.';
const COMMENT_TWO = 'Second comment adds another complete perspective.';
const RSS_SUMMARY =
  'The RSS summary explains the recent important development. '.repeat(8);
const RSS_CONTENT =
  'The full RSS content adds clear named-publication detail. '.repeat(6);

function makeSnapshot(overrides: Partial<LinkSnapshot> = {}): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: 'https://example.com/canonical',
    finalUrl: 'https://example.com/final',
    title: 'Linked page title',
    siteName: 'Example News',
    author: 'Jane Reporter',
    publishedAt: '2026-12-16T10:00:00.000Z',
    text: DEFAULT_SNAPSHOT_TEXT,
    truncated: false,
    images: [],
    failureCode: null,
    contentHash: 'snapshot-hash',
    ...overrides,
  };
}

function makeMedia(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://cdn.example.com/photo.jpg',
    storedPath: DEFAULT_MEDIA_PATH,
    sha256: DEFAULT_MEDIA_SHA,
    width: 1600,
    height: 900,
    fetchStatus: 'stored',
    ...overrides,
  };
}

function makeComment(
  index: number,
  body: string,
  author = 'commenter-' + index,
): StoryItemComment {
  return {
    id: 'comment-' + index,
    redditId: 'reddit-comment-' + index,
    author,
    body,
    score: index,
    publishedAt: '2026-12-16T10:0' + index + ':00.000Z',
    parentRedditId: null,
    isOp: index === 1,
  };
}

interface RedditPayloadOptions {
  body?: string;
  comments?: StoryItemComment[];
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

function makeRedditPayload(
  options: RedditPayloadOptions = {},
): RedditStoryItemPayload {
  return {
    postKind: 'text',
    body: options.body ?? DEFAULT_POST_BODY,
    comments: options.comments ?? [
      makeComment(1, COMMENT_ONE, 'alice'),
      makeComment(2, COMMENT_TWO, 'bob'),
    ],
    linkSnapshot:
      options.linkSnapshot === undefined
        ? makeSnapshot()
        : options.linkSnapshot,
    media: options.media ?? [makeMedia()],
  };
}

interface RssPayloadOptions {
  summary?: string;
  content?: string | null;
  publication?: string;
  link?: string;
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

function makeRssPayload(options: RssPayloadOptions = {}): RssStoryItemPayload {
  return {
    summary: options.summary ?? RSS_SUMMARY,
    content: options.content === undefined ? RSS_CONTENT : options.content,
    publication: 'Wed, 16 Dec 2026 08:00:00 +0000',
    link: options.link ?? RSS_URL,
    linkSnapshot:
      options.linkSnapshot === undefined
        ? makeSnapshot()
        : options.linkSnapshot,
    media: options.media ?? [makeMedia({ storedPath: 'media/news-photo.jpg' })],
  };
}

interface StoryOptions {
  id?: string;
  channelId?: string;
  kind?: StoryKind;
  status?: StoryStatus;
  title?: string;
  useByAt?: Date;
  materialVersion?: number;
  gatedVersion?: number;
  gateAttempts?: number;
}

function makeStory(options: StoryOptions = {}): Story {
  const kind = options.kind ?? 'call_in';
  const story = new Story(
    options.channelId ?? CHANNEL,
    kind,
    options.status ?? 'open',
    options.title ?? (kind === 'call_in' ? CALL_IN_TITLE : NEWS_TITLE),
    options.useByAt ?? FUTURE,
    options.id ?? 'story-1',
    new Date('2026-12-16T07:00:00.000Z'),
    new Date('2026-12-16T07:00:00.000Z'),
  );
  story.materialVersion = options.materialVersion ?? 1;
  story.gatedVersion = options.gatedVersion ?? 0;
  story.gateAttempts = options.gateAttempts ?? 0;
  return story;
}

interface RedditItemOptions {
  id?: string;
  storyId?: string;
  itemId?: string;
  title?: string;
  url?: string;
  sourceName?: string;
  publishedAt?: Date;
  position?: number;
  suppressed?: boolean;
  payload?: RedditStoryItemPayload;
}

function makeRedditStoryItem(options: RedditItemOptions = {}): StoryItem {
  const item = new StoryItem(
    CHANNEL,
    options.storyId ?? 'story-1',
    'reddit_post',
    options.itemId ?? 'raw-reddit-post-1',
    'reddit',
    'subreddit-1',
    options.sourceName ?? 'r/programming',
    options.title ?? POST_TITLE,
    options.url ?? POST_URL,
    options.publishedAt ?? POST_PUBLISHED,
    options.payload ?? makeRedditPayload(),
    options.position ?? 0,
    options.id ?? 'story-item-1',
    new Date('2026-12-16T09:05:00.000Z'),
  );
  item.author = 'original_poster';
  item.score = 42;
  if (options.suppressed !== undefined) item.suppressed = options.suppressed;
  return item;
}

interface RssItemOptions {
  id?: string;
  storyId?: string;
  itemId?: string;
  title?: string;
  url?: string;
  sourceName?: string;
  publishedAt?: Date;
  position?: number;
  suppressed?: boolean;
  payload?: RssStoryItemPayload;
}

function makeRssStoryItem(options: RssItemOptions = {}): StoryItem {
  const item = new StoryItem(
    CHANNEL,
    options.storyId ?? 'story-1',
    'rss_article',
    options.itemId ?? 'raw-rss-article-1',
    'rss',
    'feed-1',
    options.sourceName ?? 'Example Feed',
    options.title ?? RSS_TITLE,
    options.url ?? RSS_URL,
    options.publishedAt ?? RSS_PUBLISHED,
    options.payload ?? makeRssPayload(),
    options.position ?? 0,
    options.id ?? 'story-item-1',
    new Date('2026-12-16T08:05:00.000Z'),
  );
  item.author = 'Reporter Name';
  item.score = null;
  if (options.suppressed !== undefined) item.suppressed = options.suppressed;
  return item;
}

function goodDecision(
  overrides: Partial<GateDecisionResponse> = {},
): GateDecisionResponse {
  return {
    verdict: 'good',
    score: 78,
    reasonCodes: ['clear_stakes', 'concrete_details'],
    reason: 'Concrete dilemma with real stakes.',
    reporterSuitable: false,
    ...overrides,
  };
}

function badDecision(
  overrides: Partial<GateDecisionResponse> = {},
): GateDecisionResponse {
  return {
    verdict: 'bad',
    score: 31,
    reasonCodes: ['thin_material', 'unclear'],
    reason: 'Too thin to carry a segment.',
    reporterSuitable: false,
    ...overrides,
  };
}

describe('StoryGateService', () => {
  let service: StoryGateService;
  let storyRepo: { find: jest.Mock; nativeUpdate: jest.Mock };
  let storyItemRepo: { find: jest.Mock };
  let gateClient: {
    decide: jest.Mock<Promise<GateDecisionResponse>, [GateDecisionRequest]>;
  };

  beforeEach(async () => {
    storyRepo = {
      find: jest.fn().mockResolvedValue([]),
      nativeUpdate: jest.fn().mockResolvedValue(1),
    };
    storyItemRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    gateClient = {
      decide: jest.fn<Promise<GateDecisionResponse>, [GateDecisionRequest]>(),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        StoryGateService,
        {
          provide: getRepositoryToken(StorySchema),
          useValue: storyRepo,
        },
        {
          provide: getRepositoryToken(StoryItemSchema),
          useValue: storyItemRepo,
        },
        {
          provide: GATE_DECISION_CLIENT,
          useValue: gateClient,
        },
      ],
    }).compile();

    service = moduleRef.get<StoryGateService>(StoryGateService);
  });

  function lastUpdate(): {
    criteria: Record<string, unknown>;
    data: Record<string, unknown>;
  } {
    const calls = storyRepo.nativeUpdate.mock.calls;
    const call = calls[calls.length - 1] as [unknown, unknown];
    return {
      criteria: call[0] as Record<string, unknown>,
      data: call[1] as Record<string, unknown>,
    };
  }

  function setupSingleStory(story: Story, items: StoryItem[]): void {
    storyRepo.find.mockResolvedValue([story]);
    storyItemRepo.find.mockResolvedValue(items);
  }

  it('approves a due call-in story with the complete gate result and prompt material', async () => {
    const story = makeStory();
    const item = makeRedditStoryItem();
    setupSingleStory(story, [item]);
    const decision = goodDecision({ reporterSuitable: true });
    gateClient.decide.mockResolvedValue(decision);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result).toEqual({
      due: 1,
      approved: 1,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 0,
    });
    expect(storyRepo.find).toHaveBeenCalledWith(
      { channelId: CHANNEL, status: 'open' },
      expect.anything(),
    );
    expect(storyItemRepo.find).toHaveBeenCalledWith(
      {
        channelId: CHANNEL,
        storyId: { $in: ['story-1'] },
        suppressed: false,
      },
      expect.anything(),
    );
    expect(gateClient.decide).toHaveBeenCalledTimes(1);

    const request = gateClient.decide.mock.calls[0][0];
    expect(request.systemPrompt).toContain('call-in');
    expect(request.userPrompt).toContain('Kind: call_in');
    expect(request.userPrompt).toContain(CALL_IN_TITLE);
    expect(request.userPrompt).toContain(POST_TITLE);
    expect(request.userPrompt).toContain('r/programming');
    expect(request.userPrompt).toContain(POST_PUBLISHED.toISOString());
    expect(request.userPrompt).toContain(DEFAULT_POST_BODY);
    expect(request.userPrompt).toContain(COMMENT_ONE);
    expect(request.userPrompt).toContain(COMMENT_TWO);
    expect(request.userPrompt).toContain('alice');
    expect(request.userPrompt).toContain('bob');
    expect(request.userPrompt).toContain(DEFAULT_SNAPSHOT_TEXT);
    expect(request.userPrompt).toContain(DEFAULT_MEDIA_PATH);
    expect(request.userPrompt).toContain(DEFAULT_MEDIA_SHA);
    expect(request.responseSchema.safeParse(decision).success).toBe(true);

    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
    const { criteria, data } = lastUpdate();
    expect(criteria).toEqual({
      id: 'story-1',
      status: 'open',
      materialVersion: 1,
    });
    expect(data).toMatchObject({
      status: 'approved',
      parkedReason: null,
      qualityScore: 78,
      qualityVerdict: 'good',
      qualityReason: 'Concrete dilemma with real stakes.',
      qualityReasonCodes: ['clear_stakes', 'concrete_details'],
      reporterSuitable: false,
      gatePromptVersion: STORY_GATE_PROMPT_VERSION,
      gatedAt: NOW,
      gatedVersion: 1,
      updatedAt: NOW,
    });
    expect(data).not.toHaveProperty('gateAttempts');
  });

  it('approves a news roundup and stores reporterSuitable for news', async () => {
    const story = makeStory({ kind: 'news_roundup', title: NEWS_TITLE });
    const item = makeRssStoryItem();
    setupSingleStory(story, [item]);
    const decision = goodDecision({
      score: 84,
      reasonCodes: ['recent', 'named_publication'],
      reason: 'Recent and clear from a named publication.',
      reporterSuitable: true,
    });
    gateClient.decide.mockResolvedValue(decision);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result.approved).toBe(1);
    const request = gateClient.decide.mock.calls[0][0];
    expect(request.userPrompt).toContain('Kind: news_roundup');
    expect(request.userPrompt).toContain(NEWS_TITLE);
    expect(request.userPrompt).toContain(RSS_TITLE);
    expect(request.userPrompt).toContain('Example Feed');
    expect(request.userPrompt).toContain(RSS_PUBLISHED.toISOString());
    expect(request.userPrompt).toContain(RSS_SUMMARY);
    expect(request.userPrompt).toContain(RSS_CONTENT);
    expect(request.userPrompt).toContain('Wed, 16 Dec 2026 08:00:00 +0000');
    expect(request.userPrompt).toContain(DEFAULT_SNAPSHOT_TEXT);
    expect(request.userPrompt).toContain('media/news-photo.jpg');
    expect(request.userPrompt).toContain(NEWS_FIELD_REPORTER_QUESTION);

    const { criteria, data } = lastUpdate();
    expect(criteria).toEqual({
      id: 'story-1',
      status: 'open',
      materialVersion: 1,
    });
    expect(data).toMatchObject({
      status: 'approved',
      parkedReason: null,
      qualityScore: 84,
      qualityVerdict: 'good',
      reporterSuitable: true,
      gatePromptVersion: STORY_GATE_PROMPT_VERSION,
      gatedAt: NOW,
      gatedVersion: 1,
      updatedAt: NOW,
    });
    expect(data).not.toHaveProperty('gateAttempts');
  });

  it('defaults reporterSuitable to false when the decision omits it', async () => {
    const story = makeStory({ kind: 'news_roundup', title: NEWS_TITLE });
    setupSingleStory(story, [makeRssStoryItem()]);
    const decision: GateDecisionResponse = {
      verdict: 'good',
      score: 70,
      reasonCodes: ['recent'],
      reason: 'Fresh and clear.',
    };
    gateClient.decide.mockResolvedValue(decision);

    await service.gateDueStories(CHANNEL, NOW);

    const { data } = lastUpdate();
    expect(data.reporterSuitable).toBe(false);
  });

  it('parks a bad gate verdict as parked/gate_failed and stores the answer', async () => {
    const story = makeStory();
    setupSingleStory(story, [makeRedditStoryItem()]);
    const decision = badDecision();
    gateClient.decide.mockResolvedValue(decision);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result).toEqual({
      due: 1,
      approved: 0,
      gateFailed: 1,
      precheckFailed: 0,
      skipped: 0,
    });
    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
    const { criteria, data } = lastUpdate();
    expect(criteria).toEqual({
      id: 'story-1',
      status: 'open',
      materialVersion: 1,
    });
    expect(data).toMatchObject({
      status: 'parked',
      parkedReason: 'gate_failed',
      qualityScore: 31,
      qualityVerdict: 'bad',
      qualityReason: 'Too thin to carry a segment.',
      qualityReasonCodes: ['thin_material', 'unclear'],
      reporterSuitable: false,
      gatePromptVersion: STORY_GATE_PROMPT_VERSION,
      gatedAt: NOW,
      gatedVersion: 1,
      updatedAt: NOW,
    });
    expect(data).not.toHaveProperty('gateAttempts');
  });

  it.each([
    [
      'no included items',
      () => ({ story: makeStory(), items: [] as StoryItem[] }),
    ],
    [
      'short title',
      () => ({
        story: makeStory({ title: 'Too short' }),
        items: [makeRedditStoryItem()],
      }),
    ],
    [
      'stale useByAt',
      () => ({
        story: makeStory({ useByAt: NOW }),
        items: [makeRedditStoryItem()],
      }),
    ],
    [
      'item kind mismatch',
      () => ({
        story: makeStory(),
        items: [makeRssStoryItem()],
      }),
    ],
    [
      'missing usable link',
      () => ({
        story: makeStory(),
        items: [makeRedditStoryItem({ url: 'ftp://example.com/post' })],
      }),
    ],
    [
      'insufficient material',
      () => ({
        story: makeStory(),
        items: [
          makeRedditStoryItem({
            payload: makeRedditPayload({
              body: 'short',
              comments: [],
              linkSnapshot: null,
              media: [],
            }),
          }),
        ],
      }),
    ],
  ])(
    'parks as parked/precheck_failed without a model call for %s',
    async (_name, setup) => {
      const { story, items } = setup();
      setupSingleStory(story, items);

      const result = await service.gateDueStories(CHANNEL, NOW);

      expect(gateClient.decide).not.toHaveBeenCalled();
      expect(result).toEqual({
        due: 1,
        approved: 0,
        gateFailed: 0,
        precheckFailed: 1,
        skipped: 0,
      });
      expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
      const { criteria, data } = lastUpdate();
      expect(criteria).toEqual({
        id: story.id,
        status: 'open',
        materialVersion: story.materialVersion,
      });
      expect(data).toMatchObject({
        status: 'parked',
        parkedReason: 'precheck_failed',
        updatedAt: NOW,
      });
      expect(data).not.toHaveProperty('gateAttempts');
      expect(data).not.toHaveProperty('gatedVersion');
    },
  );

  it('excludes suppressed items from included material and prechecks', async () => {
    const story = makeStory();
    const suppressed = makeRedditStoryItem({
      id: 'suppressed-item',
      itemId: 'raw-suppressed',
      suppressed: true,
    });
    const shortIncluded = makeRedditStoryItem({
      id: 'included-item',
      itemId: 'raw-included',
      payload: makeRedditPayload({
        body: 'too little included text',
        comments: [],
        linkSnapshot: null,
        media: [],
      }),
    });
    setupSingleStory(story, [suppressed, shortIncluded]);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(gateClient.decide).not.toHaveBeenCalled();
    expect(result.precheckFailed).toBe(1);
    const { data } = lastUpdate();
    expect(data).toMatchObject({
      status: 'parked',
      parkedReason: 'precheck_failed',
    });
  });

  it('never puts suppressed item text in the gate prompt', async () => {
    const story = makeStory();
    const suppressed = makeRedditStoryItem({
      id: 'suppressed-item',
      itemId: 'raw-suppressed',
      suppressed: true,
      payload: makeRedditPayload({
        body: 'SUPPRESSED_SECRET_TEXT should never reach the model',
      }),
    });
    const included = makeRedditStoryItem({
      id: 'included-item',
      itemId: 'raw-included',
    });
    setupSingleStory(story, [suppressed, included]);
    gateClient.decide.mockResolvedValue(goodDecision());

    await service.gateDueStories(CHANNEL, NOW);

    const request = gateClient.decide.mock.calls[0][0];
    expect(request.userPrompt).not.toContain('SUPPRESSED_SECRET_TEXT');
    expect(request.userPrompt).toContain(DEFAULT_POST_BODY);
    expect(gateClient.decide).toHaveBeenCalledTimes(1);
  });

  it('ignores open stories whose gatedVersion already matches materialVersion', async () => {
    const upToDate = makeStory({ materialVersion: 2, gatedVersion: 2 });
    storyRepo.find.mockResolvedValue([upToDate]);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result).toEqual({
      due: 0,
      approved: 0,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 0,
    });
    expect(storyItemRepo.find).not.toHaveBeenCalled();
    expect(gateClient.decide).not.toHaveBeenCalled();
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
  });

  it('leaves the story unchanged and does not throw when a conditional gate write affects zero rows', async () => {
    const story = makeStory();
    setupSingleStory(story, [makeRedditStoryItem()]);
    gateClient.decide.mockResolvedValue(goodDecision());
    storyRepo.nativeUpdate.mockResolvedValue(0);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result).toEqual({
      due: 1,
      approved: 0,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 1,
    });
    const { criteria } = lastUpdate();
    expect(criteria).toEqual({
      id: 'story-1',
      status: 'open',
      materialVersion: 1,
    });
    expect(story.status).toBe('open');
    expect(story.parkedReason).toBeNull();
    expect(story.qualityVerdict).toBeNull();
    expect(story.gatedAt).toBeNull();
  });

  it('does not throw when a conditional precheck write affects zero rows', async () => {
    const story = makeStory({ title: 'Too short' });
    setupSingleStory(story, [makeRedditStoryItem()]);
    storyRepo.nativeUpdate.mockResolvedValue(0);

    const result = await service.gateDueStories(CHANNEL, NOW);

    expect(result).toEqual({
      due: 1,
      approved: 0,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 1,
    });
    expect(story.status).toBe('open');
    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
  });

  it('does not reset gate_attempts on a successful gate', async () => {
    const story = makeStory({ gateAttempts: 2 });
    setupSingleStory(story, [makeRedditStoryItem()]);
    gateClient.decide.mockResolvedValue(goodDecision());

    await service.gateDueStories(CHANNEL, NOW);

    const { data } = lastUpdate();
    expect(data).not.toHaveProperty('gateAttempts');
    expect(story.gateAttempts).toBe(2);
  });

  it.each([
    ['provider outage', new Error('provider unavailable')],
    ['format failure', new Error('invalid structured answer')],
  ])(
    'increments gate_attempts, leaves the story open, stops and throws on %s',
    async (_name, failure) => {
      const first = makeStory({ gateAttempts: 2 });
      const second = makeStory({ id: 'story-2', gateAttempts: 0 });
      const firstItem = makeRedditStoryItem();
      const secondItem = makeRedditStoryItem({
        id: 'item-2',
        storyId: 'story-2',
        itemId: 'raw-reddit-post-2',
      });
      storyRepo.find.mockResolvedValue([first, second]);
      storyItemRepo.find.mockResolvedValue([firstItem, secondItem]);
      gateClient.decide.mockRejectedValue(failure);

      let caught: unknown;
      try {
        await service.gateDueStories(CHANNEL, NOW);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(StoryGateOutageError);
      const outage = caught as StoryGateOutageError;
      expect(outage.storyId).toBe('story-1');
      expect(outage.attempts).toBe(3);
      expect(outage.retryAfterSeconds).toBe(240);
      expect(outage.retryAfterSeconds).toBe(storyGateRetryDelaySeconds(3));
      expect(outage.cause).toBe(failure);

      expect(gateClient.decide).toHaveBeenCalledTimes(1);
      expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
      const { criteria, data } = lastUpdate();
      expect(criteria).toEqual({
        id: 'story-1',
        status: 'open',
        materialVersion: 1,
      });
      expect(data).toMatchObject({
        gateAttempts: 3,
        updatedAt: NOW,
      });
      expect(data).not.toHaveProperty('status');
      expect(data).not.toHaveProperty('parkedReason');
      expect(first.status).toBe('open');
      expect(first.parkedReason).toBeNull();
    },
  );

  it('stops the sweep after the first failing story even after an earlier success', async () => {
    const first = makeStory({ id: 'story-1', gateAttempts: 0 });
    const second = makeStory({
      id: 'story-2',
      gateAttempts: 1,
      title: 'A considered second call-in title',
    });
    const third = makeStory({
      id: 'story-3',
      gateAttempts: 0,
      title: 'A considered third call-in title',
    });
    const firstItem = makeRedditStoryItem({ storyId: 'story-1' });
    const secondItem = makeRedditStoryItem({
      id: 'item-2',
      storyId: 'story-2',
      itemId: 'raw-reddit-post-2',
    });
    const thirdItem = makeRedditStoryItem({
      id: 'item-3',
      storyId: 'story-3',
      itemId: 'raw-reddit-post-3',
    });
    storyRepo.find.mockResolvedValue([first, second, third]);
    storyItemRepo.find.mockResolvedValue([firstItem, secondItem, thirdItem]);
    gateClient.decide
      .mockResolvedValueOnce(goodDecision())
      .mockRejectedValueOnce(new Error('gate provider down'));

    let caught: unknown;
    try {
      await service.gateDueStories(CHANNEL, NOW);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StoryGateOutageError);
    const outage = caught as StoryGateOutageError;
    expect(outage.storyId).toBe('story-2');
    expect(outage.attempts).toBe(2);
    expect(outage.retryAfterSeconds).toBe(120);
    expect(gateClient.decide).toHaveBeenCalledTimes(2);
    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(2);
    const firstUpdate = storyRepo.nativeUpdate.mock.calls[0] as [
      unknown,
      unknown,
    ];
    const secondUpdate = storyRepo.nativeUpdate.mock.calls[1] as [
      unknown,
      unknown,
    ];
    expect(firstUpdate[0]).toMatchObject({ id: 'story-1' });
    expect(firstUpdate[1]).toMatchObject({ status: 'approved' });
    expect(secondUpdate[0]).toEqual({
      id: 'story-2',
      status: 'open',
      materialVersion: 1,
    });
    expect(secondUpdate[1]).toMatchObject({ gateAttempts: 2 });
    expect(third.status).toBe('open');
  });

  it('caps retryAfterSeconds at fifteen minutes for repeated failures', async () => {
    const story = makeStory({ gateAttempts: 10 });
    setupSingleStory(story, [makeRedditStoryItem()]);
    gateClient.decide.mockRejectedValue(new Error('still down'));

    let caught: unknown;
    try {
      await service.gateDueStories(CHANNEL, NOW);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StoryGateOutageError);
    const outage = caught as StoryGateOutageError;
    expect(outage.attempts).toBe(11);
    expect(outage.retryAfterSeconds).toBe(15 * 60);
    expect(outage.retryAfterSeconds).toBe(
      storyGateRetryDelaySeconds(outage.attempts),
    );
    const { data } = lastUpdate();
    expect(data.gateAttempts).toBe(11);
    expect(story.status).toBe('open');
  });

  it('does not query or gate when the claim guard is already lost', async () => {
    const story = makeStory();
    setupSingleStory(story, [makeRedditStoryItem()]);
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(false));

    await expect(
      service.gateDueStories(CHANNEL, NOW, guard),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(storyRepo.find).not.toHaveBeenCalled();
    expect(gateClient.decide).not.toHaveBeenCalled();
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
  });

  it('stops before gating further stories when the claim is lost after a gate write', async () => {
    const first = makeStory({ id: 'story-1' });
    const second = makeStory({
      id: 'story-2',
      title: 'A second considered call-in title',
    });
    const firstItem = makeRedditStoryItem({ id: 'item-1', storyId: 'story-1' });
    const secondItem = makeRedditStoryItem({
      id: 'item-2',
      storyId: 'story-2',
      itemId: 'raw-reddit-post-2',
    });
    storyRepo.find.mockResolvedValue([first, second]);
    storyItemRepo.find.mockResolvedValue([firstItem, secondItem]);
    gateClient.decide.mockResolvedValue(goodDecision());
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    storyRepo.nativeUpdate.mockImplementation(() => {
      held = false;
      return Promise.resolve(1);
    });

    await expect(
      service.gateDueStories(CHANNEL, NOW, guard),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(gateClient.decide).toHaveBeenCalledTimes(1);
    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
    expect(second.status).toBe('open');
    expect(second.gatedAt).toBeNull();
  });

  it('does not persist a gate result when the claim is lost during the model call', async () => {
    const story = makeStory();
    setupSingleStory(story, [makeRedditStoryItem()]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    gateClient.decide.mockImplementation(() => {
      held = false;
      return Promise.resolve(goodDecision());
    });

    await expect(
      service.gateDueStories(CHANNEL, NOW, guard),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(gateClient.decide).toHaveBeenCalledTimes(1);
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
    expect(story.status).toBe('open');
    expect(story.parkedReason).toBeNull();
    expect(story.qualityVerdict).toBeNull();
    expect(story.gatedAt).toBeNull();
  });

  it('does not write gate attempts or throw a gate outage when the claim is lost during a failing model call', async () => {
    const story = makeStory({ gateAttempts: 2 });
    setupSingleStory(story, [makeRedditStoryItem()]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    gateClient.decide.mockImplementation(() => {
      held = false;
      return Promise.reject(new Error('gate provider down'));
    });

    let caught: unknown;
    try {
      await service.gateDueStories(CHANNEL, NOW, guard);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(StoryClaimLostError);
    expect(caught).not.toBeInstanceOf(StoryGateOutageError);
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
    expect(story.gateAttempts).toBe(2);
    expect(story.status).toBe('open');
  });

  it('does not persist a precheck failure when the claim is lost while loading items', async () => {
    const story = makeStory({ title: 'Too short' });
    storyRepo.find.mockResolvedValue([story]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    storyItemRepo.find.mockImplementation(() => {
      held = false;
      return Promise.resolve([makeRedditStoryItem()]);
    });

    await expect(
      service.gateDueStories(CHANNEL, NOW, guard),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(gateClient.decide).not.toHaveBeenCalled();
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
    expect(story.status).toBe('open');
  });

  it('attaches stored raster bytes to the gate decision only when image input is enabled', async () => {
    const story = makeStory();
    const item = makeRedditStoryItem({
      payload: makeRedditPayload({
        media: [makeMedia({ storedPath: 'reddit/images/gate-photo.jpg' })],
      }),
    });
    setupSingleStory(story, [item]);
    const decision = goodDecision();
    gateClient.decide.mockResolvedValue(decision);
    const get = jest.fn((key: string) =>
      key === 'GATE_LLM_IMAGE_INPUT' ? 'true' : null,
    );
    const load = jest
      .fn()
      .mockResolvedValue([{ mediaType: 'image/jpeg', dataBase64: '/9j/2Q==' }]);
    const imageService = new StoryGateService(
      storyRepo as never,
      storyItemRepo as never,
      gateClient,
      { get } as never,
      { load } as never,
    );

    await expect(imageService.gateDueStories(CHANNEL, NOW)).resolves.toEqual({
      due: 1,
      approved: 1,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 0,
    });

    expect(get).toHaveBeenCalledWith('GATE_LLM_IMAGE_INPUT');
    expect(load).toHaveBeenCalledWith(['reddit/images/gate-photo.jpg']);
    const request = gateClient.decide.mock.calls[0][0];
    expect(request.imagePaths).toEqual(['reddit/images/gate-photo.jpg']);
    expect(request.images).toEqual([
      { mediaType: 'image/jpeg', dataBase64: '/9j/2Q==' },
    ]);
    expect(storyRepo.nativeUpdate).toHaveBeenCalledTimes(1);
  });

  it('leaves the gate textual and does not read storage while image input is disabled', async () => {
    setupSingleStory(makeStory(), [makeRedditStoryItem()]);
    gateClient.decide.mockResolvedValue(goodDecision());
    const get = jest.fn(() => null);
    const load = jest.fn();
    const imageService = new StoryGateService(
      storyRepo as never,
      storyItemRepo as never,
      gateClient,
      { get } as never,
      { load } as never,
    );

    await imageService.gateDueStories(CHANNEL, NOW);

    expect(load).not.toHaveBeenCalled();
    const request = gateClient.decide.mock.calls[0][0];
    expect(request.images).toBeUndefined();
  });

  it('does not call the gate when the claim is lost while reading stored images', async () => {
    const story = makeStory();
    setupSingleStory(story, [makeRedditStoryItem()]);
    let held = true;
    const guard = new StoryClaimOwnershipGuard(() => Promise.resolve(held));
    const load = jest.fn().mockImplementation(() => {
      held = false;
      return Promise.resolve([
        { mediaType: 'image/jpeg', dataBase64: '/9j/2Q==' },
      ]);
    });
    const imageService = new StoryGateService(
      storyRepo as never,
      storyItemRepo as never,
      gateClient,
      { get: () => 'on' } as never,
      { load } as never,
    );

    await expect(
      imageService.gateDueStories(CHANNEL, NOW, guard),
    ).rejects.toBeInstanceOf(StoryClaimLostError);

    expect(load).toHaveBeenCalledTimes(1);
    expect(gateClient.decide).not.toHaveBeenCalled();
    expect(storyRepo.nativeUpdate).not.toHaveBeenCalled();
    expect(story.status).toBe('open');
  });
});
