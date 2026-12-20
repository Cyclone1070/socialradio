import type { StoryMaterial } from '../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from './types/script.types';
import type { ScriptReview } from './reviewer/review.schema';
import {
  formatReviewHistory,
  formatRevisionBrief,
  formatTurns,
} from './script-prompt-render';

const story: StoryMaterial = {
  id: 'story-1',
  kind: 'call_in',
  title: 'Roommate rent split',
  score: null,
  items: [
    {
      itemKind: 'reddit_post',
      itemId: 'post-1',
      sourceKind: 'reddit',
      sourceId: 'sub-1',
      sourceName: 'r/rentdrama',
      title: 'Roommate wants 70% of the rent',
      url: 'https://reddit.com/r/rentdrama/post-1',
      author: null,
      score: null,
      publishedAt: new Date('2026-12-15T10:00:00.000Z'),
      payload: {
        postKind: 'text',
        body: 'Body text.',
        comments: [],
        linkSnapshot: null,
        media: [],
      },
    },
  ],
};

const request: ScriptRequest = {
  slot: { id: 'slot-1', kind: 'call_in', durationSeconds: 60 },
  stories: [story],
};

const turns: ScriptTurn[] = [
  { speaker: 'Nina', text: 'Hello.', delivery: { style: 'warm' } },
  { speaker: 'Sam', text: 'Hi.', delivery: { style: 'serious', pace: 'slow' } },
];

const review: ScriptReview = {
  issues: [
    {
      severity: 'hard_blocker',
      issue: 'The credit is wrong.',
      suggestion: 'Name the Harbor Gazette.',
      storyId: 'story-1',
    },
    { severity: 'should_fix', issue: 'Fix the opening.' },
    { severity: 'nitpick', issue: 'Shorten the sign-off.' },
  ],
};

describe('script prompt rendering', () => {
  it('formats turns with the speaker and delivery', () => {
    expect(formatTurns(turns)).toBe(
      'Nina (style warm): Hello.\nSam (style serious, pace slow): Hi.',
    );
  });

  it('renders a revision brief as grouped Markdown, with draft above and story names not ids', () => {
    const text = formatRevisionBrief(review, request, turns);
    expect(text).toContain('Nina (style warm): Hello.');
    expect(text).toContain('Hard blockers — must fix');
    expect(text).toContain('Should fix');
    expect(text).toContain('Nitpicks');
    expect(text).toContain('The credit is wrong.');
    expect(text).toContain('Name the Harbor Gazette.');
    expect(text).toContain('Roommate rent split');
    expect(text).not.toContain('story-1');
    expect(text).not.toContain('"verdict"');
    expect(text).not.toContain('"score"');
    expect(text).not.toContain('{"issues"');
  });

  it('renders numbered review history and says when there are none', () => {
    expect(formatReviewHistory([], request)).toBe('No prior reviews.');
    const text = formatReviewHistory([review, { issues: [] }], request);
    expect(text).toContain('Review 1');
    expect(text).toContain('Review 2');
    expect(text).toContain('The credit is wrong.');
    expect(text).toContain('No findings.');
    expect(text).not.toContain('"issues"');
  });
});
