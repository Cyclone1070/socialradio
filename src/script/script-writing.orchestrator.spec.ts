import type { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import type {
  PiAgentRuntime,
  PiAgentSession,
  PiAgentSessionOptions,
  PiAgentStructuredReply,
  PiStructuredAnswerSpec,
} from '../infrastructure/pi/pi-agent-runtime';
import { PiStructuredAnswerError } from '../infrastructure/pi/pi-agent-runtime';
import type { StoryMaterial } from '../story/types/story.types';
import type {
  ScriptRequest,
  ScriptTurn,
  WriterOutlineReply,
  WriterScriptReply,
} from './types/script.types';
import {
  ScriptWritingOrchestrator,
  SCRIPT_LOOP_LIMITS,
} from './script-writing.orchestrator';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
} from './reviewer/reviewer-prompts';
import { WRITER_SYSTEM_PROMPT } from './writers/writer-prompts';
import { ScriptRequestError } from './types/script.types';

function callInStory(): StoryMaterial {
  return {
    id: 'story-call-1',
    kind: 'call_in',
    title: 'Roommate rent split',
    score: 77,
    items: [
      {
        itemKind: 'reddit_post',
        itemId: 'post-1',
        sourceKind: 'reddit',
        sourceId: 'sub-1',
        sourceName: 'r/rentdrama',
        title: 'Roommate wants 70% of the rent',
        url: 'https://reddit.com/r/rentdrama/post-1',
        author: 'op-user',
        score: 42,
        publishedAt: new Date('2026-12-15T10:00:00.000Z'),
        payload: {
          postKind: 'text',
          body: 'Complete post body with the late detail about the shared espresso machine.',
          comments: [],
          linkSnapshot: null,
          media: [],
        },
      },
    ],
  };
}

function newsStory(): StoryMaterial {
  return {
    id: 'story-news-1',
    kind: 'news_roundup',
    title: 'Harbor bridge closure',
    score: 88,
    items: [
      {
        itemKind: 'rss_article',
        itemId: 'article-1',
        sourceKind: 'rss',
        sourceId: 'feed-1',
        sourceName: 'City News Feed',
        title: 'Harbor bridge closes Monday',
        url: 'https://news.example/bridge',
        author: 'Staff',
        score: null,
        publishedAt: new Date('2026-12-16T08:00:00.000Z'),
        payload: {
          summary: 'Complete summary about the harbor bridge closure.',
          content: 'Complete content about extra ferry boats.',
          publication: 'Harbor Gazette',
          link: 'https://news.example/bridge',
          linkSnapshot: null,
          media: [],
        },
      },
    ],
  };
}

function callInTurns(): ScriptTurn[] {
  return [
    {
      speaker: 'Nina',
      text: 'Welcome to the show tonight, we are taking your calls and starting with a story about a roommate dispute that has split a household down the middle.',
      delivery: { style: 'warm' },
    },
    {
      speaker: 'Sam',
      text: 'That is right, Nina, and the numbers are wild because one person wants seventy percent of the rent while barely using any shared space.',
      delivery: { style: 'cheerful' },
    },
    {
      speaker: 'Caller',
      text: 'I told him the lease says fifty fifty and he answered that his private bathroom means he should pay much more every single month.',
      delivery: { style: 'tender' },
    },
    {
      speaker: 'Nina',
      text: 'That bathroom does not change the lease, and you have been covering the shared bills while he argues about one room.',
      delivery: { style: 'calm' },
    },
    {
      speaker: 'Sam',
      text: 'Stick with the signed agreement, keep every receipt, and ask him to put his proposal in writing before the next rent day arrives.',
      delivery: { style: 'serious' },
    },
  ];
}

function newsTurns(tail?: string): ScriptTurn[] {
  return [
    {
      speaker: 'Bob',
      text: 'The Harbor Gazette reports that the harbor bridge will close for repairs starting Monday, forcing thousands of commuters onto the ferry.',
      delivery: { style: 'documentary' },
    },
    {
      speaker: 'Bob',
      text: 'Officials say extra boats will run every fifteen minutes, and drivers should plan an extra forty minutes each way.',
      delivery: { style: 'calm' },
    },
    {
      speaker: 'Bob',
      text: 'The Harbor Gazette says crews will replace the bridge deck over six weeks and local shops are organizing walking routes.',
      delivery: { style: 'serious' },
    },
    {
      speaker: 'Bob',
      text: 'We will keep following this story for our listeners and bring updates as the ferry schedule settles in.',
      delivery: { style: 'calm' },
    },
    {
      speaker: 'Bob',
      text:
        tail ??
        'Keep listening for the latest on the harbor bridge repair plan and the commute across the water.',
      delivery: { style: 'warm' },
    },
  ];
}

const OUTLINE =
  '# CALL-IN OUTLINE\n## STEP 1: HOST INTRO\nOUTLINE_SECRET_MARKER\n## STEP 2: CALLER BEATS\n- rent\n## STEP 3: ROOM DYNAMICS\n- debate\n## STEP 4: VERDICT\n- pay 50/50';

function callInRequest(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: {
      id: 'slot-call-1',
      kind: 'call_in',
      durationSeconds: 60,
    },
    stories: [callInStory()],
    ...overrides,
  };
}

function newsRequest(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: { id: 'slot-news-1', kind: 'news_roundup', durationSeconds: 60 },
    stories: [newsStory()],
    ...overrides,
  };
}

type Step<T> = T | Error | ((input: string) => T | Error | Promise<T | Error>);

function isStepFunction(step: unknown): step is (input: string) => unknown {
  return typeof step === 'function';
}

interface HarnessOptions {
  writer?: Array<Step<WriterScriptReply | WriterOutlineReply>>;
  reviewer?: Array<Step<{ issues: Array<Record<string, unknown>> }>>;
  usage?: number | ((role: string) => number);
  advanceMs?: number;
  writerSupportsImages?: boolean;
  reviewerSupportsImages?: boolean;
  imageLoader?: { load: jest.Mock };
}

const zeroUsage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 10,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function structured<T>(
  value: T,
  totalTokens: number,
): PiAgentStructuredReply<T> {
  return {
    value,
    text: '',
    usage: { ...zeroUsage, input: 0, output: 0, totalTokens },
    stopReason: 'toolUse',
  };
}

function harness(options: HarnessOptions = {}) {
  const writerQueue = [...(options.writer ?? [])];
  const reviewerQueue = [...(options.reviewer ?? [])];
  const writerPrompts: string[] = [];
  const reviewerPrompts: string[] = [];
  const writerImages: Array<unknown> = [];
  const reviewerImages: Array<unknown> = [];
  const sessionOptions: PiAgentSessionOptions[] = [];
  let now = 0;
  const clock = { now: () => now };
  const config = {
    get: (key: string) =>
      ({
        PI_WRITER_PROVIDER: 'openai',
        PI_WRITER_MODEL: 'writer-model',
        PI_REVIEWER_PROVIDER: 'anthropic',
        PI_REVIEWER_MODEL: 'reviewer-model',
      })[key],
  } as unknown as ConfigService;

  const openSession = jest.fn((opts: PiAgentSessionOptions) => {
    sessionOptions.push(opts);
    const isReviewer = opts.systemPrompt === REVIEWER_SYSTEM_PROMPT;
    const queue = (isReviewer ? reviewerQueue : writerQueue) as Array<
      Step<unknown>
    >;
    const promptStructured = jest.fn(
      async <T>(
        input: string,
        output: PiStructuredAnswerSpec<T>,
        images?: readonly unknown[],
      ) => {
        if (isReviewer) {
          reviewerPrompts.push(input);
          if (images) reviewerImages.push(images);
        } else {
          writerPrompts.push(input);
          if (images) writerImages.push(images);
        }
        const step = queue.shift();
        if (step === undefined) {
          throw new Error(
            `Unexpected ${isReviewer ? 'reviewer' : 'writer'} prompt: ${input.slice(0, 100)}`,
          );
        }
        if (step instanceof Error) throw step;
        const outcome = isStepFunction(step) ? await step(input) : step;
        if (outcome instanceof Error) throw outcome;
        if (outcome instanceof PiStructuredAnswerError) throw outcome;
        const value = output.parse(outcome);
        const tokens =
          typeof options.usage === 'function'
            ? options.usage(isReviewer ? 'reviewer' : 'writer')
            : (options.usage ?? 10);
        now += options.advanceMs ?? 0;
        return structured(value, tokens);
      },
    );
    const supportsImages = isReviewer
      ? options.reviewerSupportsImages === true
      : options.writerSupportsImages === true;
    return {
      supportsImages,
      prompt: jest.fn(),
      promptStructured,
    } as unknown as PiAgentSession;
  });

  const runtime = { openSession } as unknown as PiAgentRuntime;
  const orchestrator = new ScriptWritingOrchestrator(
    runtime,
    config,
    clock,
    options.imageLoader as never,
  );
  return {
    orchestrator,
    openSession,
    sessionOptions,
    writerPrompts,
    reviewerPrompts,
    writerImages,
    reviewerImages,
    getNow: () => now,
  };
}

const emptyReview = { issues: [] };
const hardIssue = {
  severity: 'hard_blocker' as const,
  issue: 'A hard problem.',
};
const fixIssue = {
  severity: 'should_fix' as const,
  issue: 'A fixable problem.',
};
const nitpick = { severity: 'nitpick' as const, issue: 'A small improvement.' };

describe('ScriptWritingOrchestrator', () => {
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest
      .spyOn(PinoLogger.prototype, 'error')
      .mockImplementation(() => {});
  });
  afterEach(() => errorSpy.mockRestore());

  it('runs call-in outline then dialogue, then an empty review, and returns ready', async () => {
    const h = harness({
      writer: [{ outline: OUTLINE }, { turns: callInTurns() }],
      reviewer: [emptyReview],
    });

    const outcome = await h.orchestrator.writeScript(callInRequest());

    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.remainingIssues).toEqual([]);
    expect(outcome.script.slotId).toBe('slot-call-1');
    expect(outcome.script.kind).toBe('call_in');
    expect(outcome.script.storyIds).toEqual(['story-call-1']);
    expect(outcome.script.turns).toEqual(callInTurns());
    expect(outcome.script.outline).toBe(OUTLINE);
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[0]).toContain('CALL-IN OUTLINE TASK');
    expect(h.writerPrompts[1]).toContain(OUTLINE);
    expect(h.reviewerPrompts).toHaveLength(1);
    expect(h.reviewerPrompts[0]).toContain('Nina (style warm):');
    expect(h.reviewerPrompts[0]).not.toContain('OUTLINE_SECRET_MARKER');
    expect(h.sessionOptions.map((o) => o.systemPrompt)).toEqual([
      WRITER_SYSTEM_PROMPT,
      WRITER_SYSTEM_PROMPT,
      REVIEWER_SYSTEM_PROMPT,
    ]);
  });

  it('runs news as one writer pass, returns a null outline and never mentions Reporter', async () => {
    const h = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [emptyReview],
    });
    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.script.kind).toBe('news_roundup');
    expect(outcome.script.outline).toBeNull();
    expect(h.writerPrompts).toHaveLength(1);
    expect(h.writerPrompts[0]).not.toContain('Reporter');
    expect(h.reviewerPrompts[0]).toContain('Bob (style documentary):');
    expect(h.openSession).toHaveBeenCalledTimes(2);
  });

  it('repairs a hard-validation failure once and then succeeds', async () => {
    const bad = newsTurns();
    bad[0] = { ...bad[0], speaker: 'Dave' };
    const h = harness({
      writer: [{ turns: bad }, { turns: newsTurns() }],
      reviewer: [emptyReview],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('ready');
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[1]).toContain('rejected');
    expect(h.writerPrompts[1]).toContain('Dave');
    expect(h.writerPrompts[1]).toContain('"speaker": "Dave"');
    expect(h.reviewerPrompts).toHaveLength(1);
  });

  it('repairs a call-in outline failure before doing both passes', async () => {
    const h = harness({
      writer: [
        { outline: 'Invalid outline without steps' },
        { outline: OUTLINE },
        { turns: callInTurns() },
      ],
      reviewer: [emptyReview],
    });

    const outcome = await h.orchestrator.writeScript(callInRequest());
    expect(outcome.kind).toBe('ready');
    expect(h.writerPrompts).toHaveLength(3);
    expect(h.writerPrompts[1]).toContain('Invalid outline without steps');
    expect(h.writerPrompts[1]).toContain('STEP 1');
    expect(h.writerPrompts[2]).toContain(OUTLINE);
  });

  it('returns hard_validation rejection after two exhausted writer attempts', async () => {
    const bad = newsTurns();
    bad[0] = { ...bad[0], speaker: 'Dave' };
    const h = harness({
      writer: [{ turns: bad }, { turns: bad }],
      reviewer: [],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.cause).toBe('hard_validation');
    expect(outcome.rejection.reason).toContain('hard validation');
    expect(outcome.rejection.slotId).toBe('slot-news-1');
    expect(outcome.rejection.storyIds).toEqual(['story-news-1']);
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.reviewerPrompts).toHaveLength(0);
  });

  it('rewrites on a should_fix, sends a readable revision brief and accepts the rewrite', async () => {
    const tail =
      'The revised script adds the ferry detail our listeners need before they leave home.';
    const h = harness({
      writer: [{ turns: newsTurns() }, { turns: newsTurns(tail) }],
      reviewer: [{ issues: [fixIssue] }, emptyReview],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.script.turns[4].text).toBe(tail);
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[1]).toContain('Should fix');
    expect(h.writerPrompts[1]).toContain('A fixable problem.');
    expect(h.writerPrompts[1]).toContain('Bob (style documentary):');
    expect(h.reviewerPrompts).toHaveLength(2);
    expect(h.reviewerPrompts[1]).toContain('A fixable problem.');
    expect(h.reviewerPrompts[1]).toContain(tail);
    expect(h.openSession).toHaveBeenCalledTimes(4);
  });

  it('accepts nitpicks only, returning them in remainingIssues without a rewrite', async () => {
    const h = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [{ issues: [nitpick] }],
    });
    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.remainingIssues).toEqual([nitpick]);
    expect(h.writerPrompts).toHaveLength(1);
    expect(h.reviewerPrompts).toHaveLength(1);
  });

  it('keeps rewriting through round three and accepts softer findings on the final round', async () => {
    const h = harness({
      writer: [
        { turns: newsTurns() },
        { turns: newsTurns('rewrite one') },
        { turns: newsTurns('rewrite two') },
      ],
      reviewer: [
        { issues: [hardIssue] },
        { issues: [fixIssue] },
        { issues: [nitpick] },
      ],
    });
    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.remainingIssues).toEqual([nitpick]);
    expect(h.reviewerPrompts).toHaveLength(3);
    expect(h.writerPrompts).toHaveLength(3);
  });

  it('rejects a third-round hard blocker, with no early stall logic', async () => {
    const h = harness({
      writer: [
        { turns: newsTurns() },
        { turns: newsTurns('rewrite one') },
        { turns: newsTurns('rewrite two') },
      ],
      reviewer: [
        { issues: [hardIssue] },
        { issues: [hardIssue] },
        { issues: [hardIssue] },
      ],
    });
    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.cause).toBe('review_hard_blocker');
    expect(outcome.rejection.reason).toContain('hard');
    expect(h.reviewerPrompts).toHaveLength(3);
    expect(h.openSession).toHaveBeenCalledTimes(6);
  });

  it('names a picked story on a hard-blocker rejection when exactly one story is named', async () => {
    const named = {
      severity: 'hard_blocker' as const,
      issue: 'This story is wrong.',
      storyId: 'story-news-1',
    };
    const h = harness({
      writer: [
        { turns: newsTurns() },
        { turns: newsTurns('one') },
        { turns: newsTurns('two') },
      ],
      reviewer: [{ issues: [named] }, { issues: [named] }, { issues: [named] }],
    });
    const outcome = await h.orchestrator.writeScript(newsRequest());
    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.storyId).toBe('story-news-1');
  });

  it('treats malformed reviewer output as a thrown reviewer_format failure, not a rejection', async () => {
    const h = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [
        new PiStructuredAnswerError('reviewer answer did not match the schema'),
      ],
    });
    await expect(
      h.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      name: 'ScriptRunError',
      category: 'reviewer_format',
    });
  });

  it('rejects a reviewer storyId outside the picked set as reviewer_format', async () => {
    const h = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [
        {
          issues: [{ severity: 'nitpick', issue: 'x', storyId: 'story-other' }],
        },
      ],
    });
    await expect(
      h.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      name: 'ScriptRunError',
      category: 'reviewer_format',
    });
  });

  it('throws provider errors as ScriptRunError(provider) from writer and reviewer', async () => {
    const writerFail = harness({
      writer: [new Error('writer down')],
      reviewer: [],
    });
    await expect(
      writerFail.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      category: 'provider',
    });
    const reviewerFail = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [new Error('reviewer down')],
    });
    await expect(
      reviewerFail.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      category: 'provider',
    });
  });

  it('turns token and wall-clock guardrails into ScriptRunError(guardrail)', async () => {
    const overTokens = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [],
      usage: SCRIPT_LOOP_LIMITS.maxTotalTokens + 1,
    });
    await expect(
      overTokens.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      category: 'guardrail',
    });
    const overTime = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [],
      advanceMs: SCRIPT_LOOP_LIMITS.maxWallClockMs + 1,
    });
    await expect(
      overTime.orchestrator.writeScript(newsRequest()),
    ).rejects.toMatchObject({
      category: 'guardrail',
    });
  });

  it('throws ScriptRequestError for an impossible request instead of returning a rejection', async () => {
    const h = harness({ writer: [], reviewer: [] });
    await expect(
      h.orchestrator.writeScript(newsRequest({ stories: [] })),
    ).rejects.toThrow(ScriptRequestError);
    expect(h.writerPrompts).toHaveLength(0);
  });

  it('sends stored images to image-capable roles only, loading them once', async () => {
    const image = { mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' };
    const imageLoader = { load: jest.fn().mockResolvedValue([image]) };
    const story = callInStory();
    story.items[0].payload.media = [
      {
        id: 'media-photo',
        position: 0,
        mediaKind: 'image',
        sourceUrl: 'https://cdn.example.com/photo.png',
        storedPath: 'reddit/images/photo.png',
        sha256: 'a'.repeat(64),
        width: 10,
        height: 10,
        fetchStatus: 'stored',
      },
    ];
    const h = harness({
      writer: [{ outline: OUTLINE }, { turns: callInTurns() }],
      reviewer: [emptyReview],
      writerSupportsImages: true,
      reviewerSupportsImages: false,
      imageLoader,
    });

    const outcome = await h.orchestrator.writeScript(
      callInRequest({ stories: [story] }),
    );
    expect(outcome.kind).toBe('ready');
    expect(imageLoader.load).toHaveBeenCalledTimes(1);
    expect(imageLoader.load).toHaveBeenCalledWith(['reddit/images/photo.png']);
    expect(h.writerImages).toHaveLength(2);
    expect(h.writerImages[0]).toEqual([image]);
    expect(h.reviewerImages).toEqual([]);
  });

  it('does not read stored images for text-only writer and reviewer models', async () => {
    const imageLoader = { load: jest.fn() };
    const story = callInStory();
    story.items[0].payload.media = [
      {
        id: 'media-photo',
        position: 0,
        mediaKind: 'image',
        sourceUrl: 'https://cdn.example.com/photo.png',
        storedPath: 'reddit/images/photo.png',
        sha256: 'a'.repeat(64),
        width: 10,
        height: 10,
        fetchStatus: 'stored',
      },
    ];
    const h = harness({
      writer: [{ outline: OUTLINE }, { turns: callInTurns() }],
      reviewer: [emptyReview],
      imageLoader,
    });
    await h.orchestrator.writeScript(callInRequest({ stories: [story] }));
    expect(imageLoader.load).not.toHaveBeenCalled();
    expect(h.writerImages).toEqual([]);
    expect(h.reviewerImages).toEqual([]);
  });

  it('remembers the prior review in the next reviewer prompt but not a round number', async () => {
    const h = harness({
      writer: [{ turns: newsTurns() }, { turns: newsTurns('rewrite one') }],
      reviewer: [{ issues: [fixIssue] }, emptyReview],
    });
    await h.orchestrator.writeScript(newsRequest());
    expect(h.reviewerPrompts[1]).toContain('## Review 1');
    expect(h.reviewerPrompts[1]).not.toContain('Review 2');
    expect(h.reviewerPrompts[1]).not.toMatch(/round\s*2/i);
    expect(h.reviewerPrompts[0]).toContain('No prior reviews.');
  });

  it('records prompt and schema versions in the review logs and does not use scores', async () => {
    const infoSpy = jest
      .spyOn(PinoLogger.prototype, 'info')
      .mockImplementation(() => {});
    const h = harness({
      writer: [{ turns: newsTurns() }],
      reviewer: [emptyReview],
    });
    await h.orchestrator.writeScript(newsRequest());
    const metas = infoSpy.mock.calls.map(
      ([meta]) => meta as Record<string, unknown>,
    );
    expect(
      metas.some(
        (meta) =>
          meta['reviewerSchemaVersion'] === 'script-review-v2' &&
          meta['reviewerPromptVersion'] === REVIEWER_PROMPT_VERSION,
      ),
    ).toBe(true);
    expect(metas.some((meta) => 'score' in meta || 'verdict' in meta)).toBe(
      false,
    );
    infoSpy.mockRestore();
  });
});
