import type { StoryMaterial } from '../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from './types/script.types';
import {
  CALL_IN_CAST,
  describeOutlineProblem,
  describeRequestProblems,
  validateScript,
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
          comments: [
            {
              id: 'c1',
              redditId: 'r-c1',
              author: 'commenter',
              body: 'Check the lease.',
              score: 100,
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

export function newsTurns(
  options: { reporter?: boolean; credit?: boolean } = {},
): ScriptTurn[] {
  const credit = options.credit === false ? 'A publication' : 'Harbor Gazette';
  const turns: ScriptTurn[] = [
    {
      speaker: 'Bob',
      text: `The ${credit} reports that the harbor bridge will close for repairs starting Monday, forcing thousands of commuters onto the ferry.`,
    },
    {
      speaker: 'Reporter',
      text: 'I am standing by the ferry terminal where queues already stretch around the block, and officials say extra boats will run every fifteen minutes.',
    },
    {
      speaker: 'Bob',
      text: `The ${credit} says crews will replace the bridge deck over six weeks, and drivers should plan an extra forty minutes each way.`,
    },
    {
      speaker: 'Reporter',
      text: 'Local shop owners say the closure could hurt holiday sales, though many are organizing walking routes for customers who live nearby.',
    },
    {
      speaker: 'Bob',
      text: 'We will keep following this story for our listeners and bring updates as the ferry schedule settles in.',
    },
  ];
  return options.reporter === false
    ? turns.filter((turn) => turn.speaker !== 'Reporter')
    : turns;
}

function callInRequest(
  overrides: Partial<ScriptRequest['slot']> = {},
): ScriptRequest {
  return {
    slot: {
      id: 'slot-1',
      kind: 'call_in',
      durationSeconds: 60,
      allowFieldReporter: false,
      ...overrides,
    },
    stories: [callInStory()],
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

describe('script hard validation', () => {
  it('accepts a valid call-in script', () => {
    const result = validateScript({
      request: callInRequest(),
      turns: callInTurns(),
      outline: '## STEP 1\n## STEP 2\n## STEP 3\n## STEP 4',
    });

    expect(result).toEqual({ valid: true, problems: [] });
  });

  it('rejects the wrong cast', () => {
    const turns = callInTurns();
    turns[0] = { speaker: 'Dave', text: turns[0].text };

    const result = validateScript({
      request: callInRequest(),
      turns,
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('Dave');
  });

  it('rejects fewer than five turns', () => {
    const result = validateScript({
      request: callInRequest(),
      turns: callInTurns().slice(0, 4),
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('at least 5');
  });

  it('accepts a valid news script with credits and reporter', () => {
    const result = validateScript({
      request: newsRequest(),
      turns: newsTurns(),
    });

    expect(result).toEqual({ valid: true, problems: [] });
  });

  it('rejects a news script that does not credit the picked story', () => {
    const result = validateScript({
      request: newsRequest(),
      turns: newsTurns({ credit: false }),
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('credit');
  });

  it('rejects a news script missing the reporter when a reporter story was picked', () => {
    const result = validateScript({
      request: newsRequest(),
      turns: newsTurns({ reporter: false }),
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('Reporter');
  });

  it('rejects Reporter when the slot does not allow a field reporter', () => {
    const request = newsRequest({
      slot: {
        id: 'slot-news-1',
        kind: 'news_roundup',
        durationSeconds: 60,
        allowFieldReporter: false,
      },
      reporterStoryId: undefined,
    });

    const result = validateScript({
      request,
      turns: newsTurns(),
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('Reporter');
  });

  it('rejects an opening that contradicts the continuity directive', () => {
    const request = {
      ...callInRequest(),
      continuityDirective:
        '[welcome-back] Listeners just heard a break; continue naturally.',
    };
    const turns = callInTurns();
    turns[0] = {
      speaker: 'Nina',
      text: 'Welcome to the show tonight, we are taking your calls and starting with a story about a roommate dispute that has split a household down the middle.',
    };

    const result = validateScript({ request, turns });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('opening');
  });

  it('rejects a script whose word count does not fit the slot duration', () => {
    const request = callInRequest({ durationSeconds: 600 });

    const result = validateScript({ request, turns: callInTurns() });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('words');
  });

  it('derives the word budget from duration', () => {
    const budget = wordBudgetForDuration(600);

    expect(budget.targetWords).toBe(1500);
    expect(budget.minWords).toBeLessThan(budget.targetWords);
    expect(budget.maxWords).toBeGreaterThan(budget.targetWords);
  });

  it('rejects a writer that invents an unpicked story id', () => {
    const result = validateScript({
      request: callInRequest(),
      turns: callInTurns(),
      claimedStoryIds: ['story-call-1', 'story-other'],
    });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('story-other');
  });

  it('rejects a story whose kind does not match the slot', () => {
    const request = {
      ...callInRequest(),
      stories: [{ ...newsStory(), kind: 'news_roundup' as const }],
    };

    const result = validateScript({ request, turns: callInTurns() });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('news_roundup');
  });

  it('rejects missing required call-in speakers', () => {
    const turns = callInTurns().filter((turn) => turn.speaker !== 'Caller');
    const result = validateScript({ request: callInRequest(), turns });

    expect(result.valid).toBe(false);
    expect(result.problems.join(' ')).toContain('Caller');
  });

  it('describes outline header problems', () => {
    expect(describeOutlineProblem('')).toContain('empty');
    expect(describeOutlineProblem('## STEP 1\n## STEP 2')).toContain('STEP 3');
  });

  it('describes invalid request reporter settings', () => {
    expect(
      describeRequestProblems(
        newsRequest({ reporterStoryId: 'story-unknown' }),
      ).join(' '),
    ).toContain('story-unknown');
    expect(
      describeRequestProblems(
        newsRequest({
          slot: {
            id: 'slot-news-1',
            kind: 'news_roundup',
            durationSeconds: 60,
            allowFieldReporter: false,
          },
        }),
      ).join(' '),
    ).toContain('field reporter');
    expect(
      describeRequestProblems({ ...callInRequest(), stories: [] }),
    ).not.toEqual([]);
  });

  it('exports the locked call-in cast', () => {
    expect([...CALL_IN_CAST]).toEqual(['Nina', 'Sam', 'Caller']);
  });
});
