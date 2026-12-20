import type { StoryMaterial } from '../story/types/story.types';
import type { Script, ScriptRequest, ScriptTurn } from './types/script.types';
import {
  CALL_IN_CAST,
  buildScriptFromReply,
  countSpokenWords,
  describeOutlineProblem,
  describeRequestProblems,
  describeScriptInvariantProblems,
  describeVocalTagProblems,
  normalizeSpeakerForCast,
  stripVocalTags,
  wordBudgetForDuration,
} from './script-validator';

export function callInStory(): StoryMaterial {
  return {
    id: 'story-call-1',
    kind: 'call_in',
    title: 'Roommate rent split',
    score: 81,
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
          body: 'My roommate wants me to pay 70% of the rent.',
          comments: [],
          linkSnapshot: null,
          media: [],
        },
      },
    ],
  };
}

export function newsStory(id = 'story-news-1'): StoryMaterial {
  return {
    id,
    kind: 'news_roundup',
    title: 'Harbor bridge closure',
    score: 90,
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
          summary: 'The harbor bridge closes for repairs.',
          content: 'Crews will replace the deck over six weeks.',
          publication: 'Harbor Gazette',
          link: 'https://news.example/bridge',
          linkSnapshot: null,
          media: [],
        },
      },
    ],
  };
}

export function callInTurns(): ScriptTurn[] {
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

export function newsTurns(credit = 'Harbor Gazette'): ScriptTurn[] {
  return [
    {
      speaker: 'Bob',
      text: `The ${credit} reports that the harbor bridge will close for repairs starting Monday, forcing thousands of commuters onto the ferry.`,
      delivery: { style: 'documentary' },
    },
    {
      speaker: 'Bob',
      text: 'Officials say extra boats will run every fifteen minutes, and drivers should plan an extra forty minutes each way.',
      delivery: { style: 'calm' },
    },
    {
      speaker: 'Bob',
      text: `The ${credit} says crews will replace the bridge deck over six weeks and local shops are organizing walking routes.`,
      delivery: { style: 'serious' },
    },
    {
      speaker: 'Bob',
      text: 'We will keep following this story for our listeners and bring updates as the ferry schedule settles in.',
      delivery: { style: 'calm' },
    },
    {
      speaker: 'Bob',
      text: 'Keep listening for the latest on the harbor bridge repair plan and the commute across the water.',
      delivery: { style: 'warm' },
    },
  ];
}

function callInRequest(
  overrides: Partial<ScriptRequest['slot']> = {},
): ScriptRequest {
  return {
    slot: { id: 'slot-1', kind: 'call_in', durationSeconds: 60, ...overrides },
    stories: [callInStory()],
  };
}

function newsRequest(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: { id: 'slot-news-1', kind: 'news_roundup', durationSeconds: 60 },
    stories: [newsStory()],
    ...overrides,
  };
}

const OUTLINE = '## STEP 1\n## STEP 2\n## STEP 3\n## STEP 4';

function callInResult(request = callInRequest(), turns = callInTurns()) {
  return buildScriptFromReply({ request, reply: { turns }, outline: OUTLINE });
}

describe('script hard validation', () => {
  it('accepts a valid call-in script and returns the built domain value', () => {
    const result = callInResult();
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.script).toMatchObject({
      slotId: 'slot-1',
      kind: 'call_in',
      storyIds: ['story-call-1'],
      outline: OUTLINE,
    });
    expect(result.script.turns).toHaveLength(5);
  });

  it('rejects the wrong cast and normalises a permitted speaker before returning it', () => {
    const wrong = callInTurns();
    wrong[0] = { ...wrong[0], speaker: 'Dave' };
    const bad = callInResult(callInRequest(), wrong);
    expect(bad.valid).toBe(false);
    if (!bad.valid) expect(bad.problems.join(' ')).toContain('Dave');

    const normalized = callInTurns();
    normalized[0] = { ...normalized[0], speaker: 'nina' };
    const good = callInResult(callInRequest(), normalized);
    expect(good.valid).toBe(true);
    if (good.valid) expect(good.script.turns[0].speaker).toBe('Nina');
    expect(normalizeSpeakerForCast('NINA', CALL_IN_CAST)).toBe('Nina');
  });

  it('rejects fewer than five turns and a missing required speaker', () => {
    const short = callInResult(callInRequest(), callInTurns().slice(0, 4));
    expect(short.valid).toBe(false);
    if (!short.valid) expect(short.problems.join(' ')).toContain('at least 5');

    const noCaller = callInTurns().filter((turn) => turn.speaker !== 'Caller');
    const missing = callInResult(callInRequest(), noCaller);
    expect(missing.valid).toBe(false);
    if (!missing.valid) expect(missing.problems.join(' ')).toContain('Caller');
  });

  it('accepts a valid news script with credits and only Bob', () => {
    const result = buildScriptFromReply({
      request: newsRequest(),
      reply: { turns: newsTurns() },
    });
    expect(result.valid).toBe(true);
  });

  it('rejects a news script without a credit or with a Reporter turn', () => {
    const noCredit = buildScriptFromReply({
      request: newsRequest(),
      reply: { turns: newsTurns('A publication') },
    });
    expect(noCredit.valid).toBe(false);
    if (!noCredit.valid)
      expect(noCredit.problems.join(' ')).toContain('credit');

    const reporter = newsTurns();
    reporter[1] = { ...reporter[1], speaker: 'Reporter' };
    const bad = buildScriptFromReply({
      request: newsRequest(),
      reply: { turns: reporter },
    });
    expect(bad.valid).toBe(false);
    if (!bad.valid) expect(bad.problems.join(' ')).toContain('Reporter');
  });

  it('rejects an opening that contradicts the continuity directive', () => {
    const request = {
      ...callInRequest(),
      continuityDirective:
        '[welcome-back] Listeners just heard a break; continue naturally.',
    };
    const result = callInResult(request);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.problems.join(' ')).toContain('opening');
  });

  it('rejects a script whose word count does not fit the slot duration', () => {
    const result = callInResult(callInRequest({ durationSeconds: 600 }));
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.problems.join(' ')).toContain('words');
    expect(wordBudgetForDuration(600).targetWords).toBe(1500);
  });

  it('rejects a mismatched story kind or missing stories at the request boundary', () => {
    const request = { ...callInRequest(), stories: [newsStory()] };
    expect(callInResult(request).valid).toBe(false);
    expect(
      describeRequestProblems({ ...callInRequest(), stories: [] }),
    ).not.toEqual([]);
  });

  it('rejects a missing or malformed call-in outline', () => {
    const missing = buildScriptFromReply({
      request: callInRequest(),
      reply: { turns: callInTurns() },
    });
    expect(missing.valid).toBe(false);
    const bad = buildScriptFromReply({
      request: callInRequest(),
      reply: { turns: callInTurns() },
      outline: 'not an outline',
    });
    expect(bad.valid).toBe(false);
    expect(describeOutlineProblem('## STEP 1\n## STEP 2')).toContain('STEP 3');
  });
});

describe('vocal tags and spoken word counting', () => {
  it('accepts every official tag, including multi-word tags, and removes only them', () => {
    for (const tag of [
      '<laugh>',
      '<heavy breath>',
      '<short pause>',
      '<throat-clearing>',
    ]) {
      expect(describeVocalTagProblems(`Hello ${tag} there.`)).toEqual([]);
    }
    expect(stripVocalTags('Hello <short pause> there.')).toBe('Hello  there.');
    expect(countSpokenWords([{ text: 'Hello <short pause> there.' }])).toBe(2);
  });

  it('rejects an unknown tag, wrong case, and a tag glued to a letter', () => {
    expect(
      describeVocalTagProblems('Hello <giggle loudly> there.'),
    ).not.toEqual([]);
    expect(describeVocalTagProblems('Hello <LAUGH> there.')).not.toEqual([]);
    expect(describeVocalTagProblems('Hello<laugh>there.')).not.toEqual([]);
    expect(describeVocalTagProblems('Hello <laugh there.')).not.toEqual([]);
    expect(describeVocalTagProblems('<laugh><sigh>')).not.toEqual([]);
    expect(describeVocalTagProblems('é<laugh>')).not.toEqual([]);
    expect(describeVocalTagProblems('e\u0301<laugh>')).not.toEqual([]);
    expect(describeVocalTagProblems('<laugh>_x')).not.toEqual([]);
    expect(describeVocalTagProblems('Hello, <laugh>!')).toEqual([]);
  });
});

describe('shared request-independent invariants', () => {
  it('passes a built script and rejects a cast/speaker error on read', () => {
    const result = callInResult();
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(describeScriptInvariantProblems(result.script)).toEqual([]);

    const broken: Script = {
      ...result.script,
      turns: result.script.turns.map((turn, index) =>
        index === 2 ? { ...turn, speaker: 'Dave' } : turn,
      ),
    };
    expect(describeScriptInvariantProblems(broken).join(' ')).toContain('Dave');
  });

  it('requires every call-in speaker', () => {
    const result = callInResult();
    if (!result.valid) return;
    const broken: Script = {
      ...result.script,
      turns: result.script.turns.filter((turn) => turn.speaker !== 'Sam'),
    };
    expect(describeScriptInvariantProblems(broken).join(' ')).toContain('Sam');
  });

  it('requires Bob for a news script on read, not just at construction', () => {
    const result = buildScriptFromReply({
      request: newsRequest(),
      reply: { turns: newsTurns() },
    });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    const bob = result.script.turns.find((turn) => turn.speaker === 'Bob')!;
    const broken: Script = {
      ...result.script,
      turns: result.script.turns
        .filter((turn) => turn !== bob)
        .concat({ ...bob }),
    };
    expect(describeScriptInvariantProblems(broken)).toEqual([]);
    const onlyNina: Script = {
      ...result.script,
      turns: result.script.turns.map((turn) => ({
        ...turn,
        speaker: 'Nina' as const,
      })),
    };
    expect(describeScriptInvariantProblems(onlyNina).join(' ')).toContain(
      'missing required speaker(s): Bob',
    );
  });
});
