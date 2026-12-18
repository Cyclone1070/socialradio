import type { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import type {
  PiAgentReply,
  PiAgentRuntime,
  PiAgentSession,
  PiAgentSessionOptions,
} from '../infrastructure/pi/pi-agent-runtime';
import type { StoryMaterial } from '../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from './types/script.types';
import type { ModelImageInput } from '../infrastructure/llm/model-image-input';
import {
  ScriptWritingOrchestrator,
  SCRIPT_LOOP_LIMITS,
} from './script-writing.orchestrator';
import { REVIEWER_SYSTEM_PROMPT } from './reviewer/reviewer-prompts';

type Step =
  | string
  | Error
  | ((input: string) => string | Error | Promise<string | Error>);

interface HarnessOptions {
  writer?: Step[];
  reviewer?: Step[];
  usage?:
    | number
    | ((role: 'writer' | 'reviewer', input: string, text: string) => number);
  advanceMs?: number | ((role: 'writer' | 'reviewer', input: string) => number);
  config?: Record<string, string | undefined>;
  writerSupportsImages?: boolean;
  reviewerSupportsImages?: boolean;
  imageLoader?: { load: jest.Mock };
}

function makeReply(text: string, totalTokens: number): PiAgentReply {
  return {
    text,
    stopReason: 'stop',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

function harness(options: HarnessOptions = {}) {
  const writerQueue = [...(options.writer ?? [])];
  const reviewerQueue = [...(options.reviewer ?? [])];
  const writerPrompts: string[] = [];
  const reviewerPrompts: string[] = [];
  const writerImages: unknown[] = [];
  const reviewerImages: unknown[] = [];
  let now = 0;
  const clock = { now: () => now };
  const configValues: Record<string, string | undefined> = {
    PI_WRITER_PROVIDER: 'openai',
    PI_WRITER_MODEL: 'writer-model',
    PI_REVIEWER_PROVIDER: 'anthropic',
    PI_REVIEWER_MODEL: 'reviewer-model',
    ...options.config,
  };
  const config = {
    get: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;
  const openSession = jest.fn((sessionOptions: PiAgentSessionOptions) => {
    const isReviewer = sessionOptions.systemPrompt === REVIEWER_SYSTEM_PROMPT;
    const role = isReviewer ? 'reviewer' : 'writer';
    const queue = isReviewer ? reviewerQueue : writerQueue;
    const prompt = jest.fn(
      async (input: string, images?: readonly ModelImageInput[]) => {
        if (isReviewer) {
          reviewerPrompts.push(input);
          if (images) reviewerImages.push(images);
        } else {
          writerPrompts.push(input);
          if (images) writerImages.push(images);
        }
        const step = queue.shift();
        if (step === undefined) {
          throw new Error(`Unexpected ${role} prompt: ${input.slice(0, 120)}`);
        }
        const outcome = typeof step === 'function' ? await step(input) : step;
        if (outcome instanceof Error) throw outcome;
        const tokens =
          typeof options.usage === 'function'
            ? options.usage(role, input, outcome)
            : (options.usage ?? 10);
        if (typeof options.advanceMs === 'function') {
          now += options.advanceMs(role, input);
        } else if (typeof options.advanceMs === 'number') {
          now += options.advanceMs;
        }
        return makeReply(outcome, tokens);
      },
    );
    const supportsImages = isReviewer
      ? options.reviewerSupportsImages === true
      : options.writerSupportsImages === true;
    const session: PiAgentSession = { supportsImages, prompt };
    return session;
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
    writerPrompts,
    reviewerPrompts,
    writerImages,
    reviewerImages,
    getNow: () => now,
    setNow: (value: number) => {
      now = value;
    },
  };
}

function callInStory(overrides: Partial<StoryMaterial> = {}): StoryMaterial {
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
          comments: [
            {
              id: 'c1',
              redditId: 'r-c1',
              author: 'commenter',
              body: 'Low-scored comment body that must reach the writer.',
              score: -2,
              publishedAt: '2026-12-15T11:00:00.000Z',
              parentRedditId: null,
              isOp: false,
            },
          ],
          linkSnapshot: null,
          media: [],
        },
      },
    ],
    ...overrides,
  };
}

function newsStory(overrides: Partial<StoryMaterial> = {}): StoryMaterial {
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
    ...overrides,
  };
}

function callInTurns(): ScriptTurn[] {
  return [
    {
      speaker: 'Nina',
      text: 'Welcome to the show tonight, we are taking your calls and starting with a story about a roommate dispute that has split a household down the middle.',
    },
    {
      speaker: 'Sam',
      text: 'That is right, Nina, and the numbers are wild because one person wants seventy percent of the rent while barely using any shared space.',
    },
    {
      speaker: 'Caller',
      text: 'I told him the lease says fifty fifty and he answered that his private bathroom means he should pay much more every single month.',
    },
    {
      speaker: 'Nina',
      text: 'That bathroom does not change the lease, and you have been covering the shared bills while he argues about one room.',
    },
    {
      speaker: 'Sam',
      text: 'Stick with the signed agreement, keep every receipt, and ask him to put his proposal in writing before the next rent day arrives.',
    },
  ];
}

function newsTurns(
  options: { reporter?: boolean; tail?: string } = {},
): ScriptTurn[] {
  const turns: ScriptTurn[] = [
    {
      speaker: 'Bob',
      text: 'The Harbor Gazette reports that the harbor bridge will close for repairs starting Monday, forcing thousands of commuters onto the ferry.',
    },
    {
      speaker: 'Reporter',
      text: 'I am standing by the ferry terminal where queues already stretch around the block, and officials say extra boats will run every fifteen minutes.',
    },
    {
      speaker: 'Bob',
      text: 'The Harbor Gazette says crews will replace the bridge deck over six weeks, and drivers should plan an extra forty minutes each way.',
    },
    {
      speaker: 'Reporter',
      text: 'Local shop owners say the closure could hurt holiday sales, though many are organizing walking routes for customers who live nearby.',
    },
    {
      speaker: 'Bob',
      text:
        options.tail ??
        'We will keep following this story for our listeners and bring updates as the ferry schedule settles in.',
    },
  ];
  return options.reporter === false
    ? turns.filter((turn) => turn.speaker !== 'Reporter')
    : turns;
}

function callInRequest(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: {
      id: 'slot-call-1',
      kind: 'call_in',
      durationSeconds: 60,
      allowFieldReporter: false,
    },
    stories: [callInStory()],
    ...overrides,
  };
}

function newsRequest(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: {
      id: 'slot-news-1',
      kind: 'news_roundup',
      durationSeconds: 60,
      allowFieldReporter: true,
    },
    stories: [newsStory()],
    reporterStoryId: 'story-news-1',
    ...overrides,
  };
}

function scriptJson(turns: ScriptTurn[]): string {
  return JSON.stringify({ turns });
}

function reviewJson(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

const SATISFIED = reviewJson({ verdict: 'satisfied', score: 92, issues: [] });
const OUTLINE =
  '# CALL-IN OUTLINE\n## STEP 1: HOST INTRO\nOUTLINE_SECRET_MARKER\n## STEP 2: CALLER BEATS\n- rent\n## STEP 3: ROOM DYNAMICS\n- debate\n## STEP 4: VERDICT\n- pay 50/50';

describe('ScriptWritingOrchestrator', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest
      .spyOn(PinoLogger.prototype, 'error')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  function failureMetas(): Array<Record<string, unknown>> {
    return errorSpy.mock.calls
      .map(([meta]) => meta as Record<string, unknown>)
      .filter((meta) => meta && typeof meta.failure === 'string');
  }

  it('runs call-in outline then dialogue, then a satisfied review, and returns ready', async () => {
    const h = harness({
      writer: [OUTLINE, scriptJson(callInTurns())],
      reviewer: [SATISFIED],
    });

    const outcome = await h.orchestrator.writeScript(callInRequest());

    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.script.slotId).toBe('slot-call-1');
    expect(outcome.script.kind).toBe('call_in');
    expect(outcome.script.storyIds).toEqual(['story-call-1']);
    expect(outcome.script.turns).toEqual(callInTurns());
    expect(outcome.script.outline).toBe(OUTLINE);
    expect(outcome.script.reporterStoryId).toBeUndefined();
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[0]).toContain(
      'Complete post body with the late detail about the shared espresso machine.',
    );
    expect(h.writerPrompts[1]).toContain(OUTLINE);
    expect(h.reviewerPrompts).toHaveLength(1);
    expect(h.reviewerPrompts[0]).toContain('Nina: Welcome to the show tonight');
    expect(h.reviewerPrompts[0]).not.toContain('OUTLINE_SECRET_MARKER');
    expect(h.openSession).toHaveBeenCalledTimes(2);
  });

  it('sends stored story images only to image-capable writer and reviewer models', async () => {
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
      writer: [OUTLINE, scriptJson(callInTurns())],
      reviewer: [SATISFIED],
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
    expect(h.writerImages).toEqual([[image], [image]]);
    expect(h.reviewerImages).toEqual([]);
    expect(h.writerPrompts[0]).not.toContain(image.dataBase64);
    expect(h.reviewerPrompts[0]).not.toContain(image.dataBase64);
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
      writer: [OUTLINE, scriptJson(callInTurns())],
      reviewer: [SATISFIED],
      imageLoader,
    });

    const outcome = await h.orchestrator.writeScript(
      callInRequest({ stories: [story] }),
    );

    expect(outcome.kind).toBe('ready');
    expect(imageLoader.load).not.toHaveBeenCalled();
    expect(h.writerImages).toEqual([]);
    expect(h.reviewerImages).toEqual([]);
  });

  it('runs news as one writer pass with reporter context and returns reporterStoryId', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [SATISFIED],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.script.slotId).toBe('slot-news-1');
    expect(outcome.script.kind).toBe('news_roundup');
    expect(outcome.script.storyIds).toEqual(['story-news-1']);
    expect(outcome.script.reporterStoryId).toBe('story-news-1');
    expect(outcome.script.outline).toBeUndefined();
    expect(h.writerPrompts).toHaveLength(1);
    expect(h.writerPrompts[0]).toContain('Reporter story: story-news-1');
    expect(h.openSession).toHaveBeenCalledTimes(2);
  });

  it('repairs a hard-validation failure once and then succeeds', async () => {
    const h = harness({
      writer: ['Dave: Wrong cast here.', scriptJson(newsTurns())],
      reviewer: [SATISFIED],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('ready');
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[1]).toContain('rejected');
    expect(h.writerPrompts[1]).toContain('Dave');
    expect(h.writerPrompts[1]).toContain('Dave: Wrong cast here.');
    expect(h.reviewerPrompts).toHaveLength(1);
  });

  it('repairs a call-in outline failure and still does both passes', async () => {
    const h = harness({
      writer: [
        'Invalid outline without steps',
        OUTLINE,
        scriptJson(callInTurns()),
      ],
      reviewer: [SATISFIED],
    });

    const outcome = await h.orchestrator.writeScript(callInRequest());

    expect(outcome.kind).toBe('ready');
    expect(h.writerPrompts).toHaveLength(3);
    expect(h.writerPrompts[1]).toContain('Invalid outline without steps');
    expect(h.writerPrompts[1]).toContain('STEP 1');
    expect(h.writerPrompts[2]).toContain(OUTLINE);
  });

  it('returns a rejection after two hard-validation failures', async () => {
    const h = harness({
      writer: ['Dave: Wrong cast here.', 'Bob: Too short.'],
      reviewer: [],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.reason).toContain('hard validation');
    expect(outcome.rejection.slotId).toBe('slot-news-1');
    expect(outcome.rejection.storyIds).toEqual(['story-news-1']);
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.reviewerPrompts).toHaveLength(0);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'hard_validation_failed',
    );
  });

  it('rewrites on blocking review issues and accepts the satisfied rewrite', async () => {
    const revisedTail =
      'The revised script adds the ferry detail our listeners need before they leave home.';
    const h = harness({
      writer: [
        scriptJson(newsTurns()),
        scriptJson(newsTurns({ tail: revisedTail })),
      ],
      reviewer: [
        reviewJson({
          verdict: 'needs_revision',
          score: 55,
          issues: [
            {
              severity: 'blocking',
              issue: 'Add the ferry detail to the final line.',
            },
          ],
        }),
        reviewJson({ verdict: 'satisfied', score: 90, issues: [] }),
      ],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('ready');
    if (outcome.kind !== 'ready') throw new Error('expected ready');
    expect(outcome.script.turns[4].text).toBe(revisedTail);
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[1]).toContain(
      'Add the ferry detail to the final line.',
    );
    expect(h.reviewerPrompts).toHaveLength(2);
    expect(h.reviewerPrompts[1]).toContain(
      'Add the ferry detail to the final line.',
    );
    expect(h.reviewerPrompts[1]).toContain(revisedTail);
    expect(h.openSession).toHaveBeenCalledTimes(2);
  });

  it('stops on stalled progress when blocking issues and score do not improve', async () => {
    const blocking = reviewJson({
      verdict: 'needs_revision',
      score: 60,
      issues: [{ severity: 'blocking', issue: 'Same blocking problem.' }],
    });
    const h = harness({
      writer: [
        scriptJson(newsTurns()),
        scriptJson(
          newsTurns({
            tail: 'A revised line that still leaves the same problem.',
          }),
        ),
      ],
      reviewer: [blocking, blocking],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.reason.toLowerCase()).toContain('stall');
    expect(h.reviewerPrompts).toHaveLength(2);
    expect(h.writerPrompts).toHaveLength(2);
    const failure = failureMetas().find(
      (meta) => meta.failure === 'stalled_progress',
    );
    expect(failure).toBeDefined();
    expect(failure?.bestDraft).toBeDefined();
  });

  it('stops when the review score does not improve even if issues change', async () => {
    const h = harness({
      writer: [
        scriptJson(newsTurns()),
        scriptJson(
          newsTurns({
            tail: 'Revision one tries a different approach to the story.',
          }),
        ),
      ],
      reviewer: [
        reviewJson({
          verdict: 'needs_revision',
          score: 70,
          issues: [{ severity: 'blocking', issue: 'Issue one.' }],
        }),
        reviewJson({
          verdict: 'needs_revision',
          score: 70,
          issues: [{ severity: 'blocking', issue: 'Issue two.' }],
        }),
      ],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'stalled_progress',
    );
  });

  it('caps reviewer verdicts at three and logs review_rounds_exhausted', async () => {
    const h = harness({
      writer: [
        scriptJson(newsTurns()),
        scriptJson(
          newsTurns({
            tail: 'First rewrite improves the ferry reporting detail.',
          }),
        ),
        scriptJson(
          newsTurns({
            tail: 'Second rewrite improves the detail again for listeners.',
          }),
        ),
      ],
      reviewer: [
        reviewJson({
          verdict: 'needs_revision',
          score: 40,
          issues: [{ severity: 'blocking', issue: 'Issue A.' }],
        }),
        reviewJson({
          verdict: 'needs_revision',
          score: 60,
          issues: [{ severity: 'blocking', issue: 'Issue B.' }],
        }),
        reviewJson({
          verdict: 'needs_revision',
          score: 80,
          issues: [{ severity: 'blocking', issue: 'Issue C.' }],
        }),
      ],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    expect(h.reviewerPrompts).toHaveLength(3);
    expect(h.writerPrompts).toHaveLength(3);
    expect(SCRIPT_LOOP_LIMITS.maxReviewerVerdicts).toBe(3);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'review_rounds_exhausted',
    );
  });

  it('stops on the provider-reported token budget and labels budget_exhausted', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [SATISFIED],
      usage: 250_001,
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.reason).toContain('token');
    expect(h.reviewerPrompts).toHaveLength(0);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'budget_exhausted',
    );
    expect(SCRIPT_LOOP_LIMITS.maxTotalTokens).toBe(250_000);
  });

  it('falls back to ceil(chars / 4) when provider usage is zero', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [SATISFIED],
      usage: 0,
    });
    const request = newsRequest();
    request.slot.focus = 'x'.repeat(1_100_000);

    const outcome = await h.orchestrator.writeScript(request);

    expect(outcome.kind).toBe('rejected');
    expect(h.reviewerPrompts).toHaveLength(0);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'budget_exhausted',
    );
  });

  it('stops on the ten-minute wall-clock limit using the injected clock', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [SATISFIED],
      advanceMs: (role) => (role === 'writer' ? 600_001 : 0),
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.reason).toContain('wall-clock');
    expect(h.reviewerPrompts).toHaveLength(0);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'budget_exhausted',
    );
    expect(SCRIPT_LOOP_LIMITS.maxWallClockMs).toBe(600_000);
  });

  it('propagates a writer provider error instead of returning a script rejection', async () => {
    const providerError = new Error('writer provider down');
    const h = harness({
      writer: [providerError],
      reviewer: [],
    });

    await expect(h.orchestrator.writeScript(newsRequest())).rejects.toThrow(
      'writer provider down',
    );
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'provider_outage',
    );
  });

  it('propagates a reviewer provider error after a hard-valid draft', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [new Error('reviewer provider down')],
    });

    await expect(h.orchestrator.writeScript(newsRequest())).rejects.toThrow(
      'reviewer provider down',
    );
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'provider_outage',
    );
  });

  it('returns a rejection when reviewer structured output is invalid and keeps the draft for audit', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: ['not valid review json'],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.reason).toContain('reviewer output');
    const failure = failureMetas().find(
      (meta) => meta.failure === 'reviewer_output_invalid',
    );
    expect(failure).toBeDefined();
    expect(failure?.bestDraft).toMatchObject({
      turns: newsTurns(),
    });
  });

  it('requires the reporter when a reporter story is picked, repairing the script if needed', async () => {
    const h = harness({
      writer: [
        scriptJson(newsTurns({ reporter: false })),
        scriptJson(newsTurns()),
      ],
      reviewer: [SATISFIED],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('ready');
    expect(h.writerPrompts).toHaveLength(2);
    expect(h.writerPrompts[1]).toContain('Reporter');
  });

  it('throws a clear configuration error when Pi model config is missing', async () => {
    const h = harness({
      writer: [scriptJson(newsTurns())],
      reviewer: [SATISFIED],
      config: { PI_WRITER_MODEL: undefined },
    });

    await expect(h.orchestrator.writeScript(newsRequest())).rejects.toThrow(
      'PI_WRITER_MODEL',
    );
  });

  it('records prompt and schema versions in review logs', async () => {
    const infoSpy = jest
      .spyOn(PinoLogger.prototype, 'info')
      .mockImplementation(() => {});
    try {
      const h = harness({
        writer: [scriptJson(newsTurns())],
        reviewer: [SATISFIED],
      });

      await h.orchestrator.writeScript(newsRequest());

      const metas = infoSpy.mock.calls
        .map(([meta]) => meta as Record<string, unknown>)
        .filter((meta) => meta && meta.role === 'reviewer');
      expect(metas).toHaveLength(1);
      expect(metas[0]).toMatchObject({
        writerPromptVersion: 'news-writer-v1',
        reviewerPromptVersion: 'reviewer-v1',
        reviewerSchemaVersion: 'script-review-v1',
      });
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('counts hard-validation repair calls against the token budget', async () => {
    const h = harness({
      writer: ['Dave: Wrong cast here.', scriptJson(newsTurns())],
      reviewer: [SATISFIED],
      usage: 150_000,
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    expect(h.reviewerPrompts).toHaveLength(0);
    expect(failureMetas().map((meta) => meta.failure)).toContain(
      'budget_exhausted',
    );
  });

  it('names the single picked news story when the final review names it', async () => {
    const review = reviewJson({
      verdict: 'needs_revision',
      score: 55,
      issues: [
        {
          severity: 'blocking',
          issue: 'The story detail is wrong.',
          storyId: 'story-news-1',
        },
      ],
    });
    const h = harness({
      writer: [
        scriptJson(newsTurns()),
        scriptJson(
          newsTurns({ tail: 'A rewrite that still repeats the wrong detail.' }),
        ),
      ],
      reviewer: [review, review],
    });

    const outcome = await h.orchestrator.writeScript(newsRequest());

    expect(outcome.kind).toBe('rejected');
    if (outcome.kind !== 'rejected') throw new Error('expected rejected');
    expect(outcome.rejection.storyIds).toEqual(['story-news-1']);
    expect(outcome.rejection.storyId).toBe('story-news-1');
  });
});
