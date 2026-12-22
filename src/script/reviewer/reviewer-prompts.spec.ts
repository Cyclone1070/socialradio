import type { StoryMaterial } from '../../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import {
  CALL_IN_REVIEWER_SYSTEM_PROMPT,
  NEWS_REVIEWER_SYSTEM_PROMPT,
  buildReviewPrompt,
  reviewerSystemPromptFor,
  reviewerPromptVersionFor,
} from './reviewer-prompts';

const story: StoryMaterial = {
  id: 'story-review-1',
  kind: 'call_in',
  title: 'Roommate rent split',
  score: 84,
  items: [
    {
      itemKind: 'reddit_post',
      itemId: 'post-review-1',
      sourceKind: 'reddit',
      sourceId: 'sub-1',
      sourceName: 'r/rentdrama',
      title: 'Roommate wants 70% of the rent',
      url: 'https://reddit.com/r/rentdrama/post-review-1',
      author: 'op-author',
      score: 42,
      publishedAt: new Date('2026-12-15T10:00:00.000Z'),
      payload: {
        postKind: 'text',
        body: 'Complete post body with a late unique paragraph about the espresso machine.',
        comments: [
          {
            id: 'c1',
            redditId: 'r-c1',
            author: 'commenter',
            body: 'Low-scored comment body that the reviewer must still see.',
            score: -3,
            publishedAt: '2026-12-15T11:00:00.000Z',
            parentRedditId: null,
            isOp: false,
          },
        ],
        linkSnapshot: {
          status: 'ok',
          canonicalUrl: 'https://example.com/lease',
          finalUrl: 'https://example.com/lease',
          title: 'Lease guide',
          siteName: 'Example Legal',
          author: null,
          publishedAt: null,
          text: 'Full link snapshot text the reviewer must see.',
          truncated: false,
          images: [
            {
              position: 0,
              storedPath: 'media/link.jpg',
              sha256: 'link-sha',
              width: 800,
              height: 600,
              caption: 'Lease chart',
              fetchStatus: 'stored',
            },
          ],
          failureCode: null,
          contentHash: 'hash',
        },
        media: [
          {
            id: 'm1',
            position: 0,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/a.jpg',
            storedPath: 'media/a.jpg',
            sha256: 'sha-a',
            width: 1200,
            height: 900,
            fetchStatus: 'stored',
          },
        ],
      },
    },
  ],
};

const request: ScriptRequest = {
  slot: {
    id: 'slot-1',
    kind: 'call_in',
    durationSeconds: 60,
    focus: 'Rent fairness',
  },
  stories: [story],
  continuityDirective: '[welcome-back] Continue naturally after the break.',
};

const turns: ScriptTurn[] = [
  {
    speaker: 'Nina',
    text: 'Welcome back to the rent conversation.',
    delivery: { style: 'warm' },
  },
  {
    speaker: 'Sam',
    text: 'The lease says fifty fifty.',
    delivery: { style: 'serious' },
  },
];

describe('reviewer prompts', () => {
  it('uses separate call-in and news reviewer prompts with the same issue severities', () => {
    expect(CALL_IN_REVIEWER_SYSTEM_PROMPT).not.toBe(
      NEWS_REVIEWER_SYSTEM_PROMPT,
    );
    expect(CALL_IN_REVIEWER_SYSTEM_PROMPT).toContain('call-in script editor');
    expect(NEWS_REVIEWER_SYSTEM_PROMPT).toContain('news-roundup script editor');
    expect(reviewerSystemPromptFor('call_in')).toBe(
      CALL_IN_REVIEWER_SYSTEM_PROMPT,
    );
    expect(reviewerSystemPromptFor('news_roundup')).toBe(
      NEWS_REVIEWER_SYSTEM_PROMPT,
    );
    for (const prompt of [
      CALL_IN_REVIEWER_SYSTEM_PROMPT,
      NEWS_REVIEWER_SYSTEM_PROMPT,
    ]) {
      expect(prompt).toContain('Report every real issue');
      expect(prompt).toContain(
        'Audit the script as a whole for quality and fitness for this slot.',
      );
      expect(prompt).toContain('there is no fixed checklist');
      expect(prompt).toContain('If nothing is wrong, return no issues.');
      expect(prompt).not.toContain('attribution comes before the claim');
      expect(prompt).not.toContain('weak first ten seconds');
      expect(prompt).toContain('starting point, not a fence');
      expect(prompt).toContain(
        'writer may add context, scenes, lines and detail',
      );
      expect(prompt).toContain('hard_blocker:');
      expect(prompt).toContain('should_fix:');
      expect(prompt).not.toContain('nitpick:');
      expect(prompt).not.toContain('satisfied');
      expect(prompt).not.toContain('"issues"');
    }
    expect(reviewerPromptVersionFor('call_in')).toContain('v5');
    expect(reviewerPromptVersionFor('news_roundup')).toContain('v6');
  });

  it('includes slot brief, complete material, readable script with delivery and prior findings', () => {
    const priorReview = {
      issues: [
        { severity: 'hard_blocker' as const, issue: 'Prior blocking issue.' },
      ],
    };
    const prompt = buildReviewPrompt(request, turns, [priorReview]);

    expect(prompt).toContain('call_in');
    expect(prompt).toContain('60');
    expect(prompt).toContain('Rent fairness');
    expect(prompt).toContain('Continue naturally after the break.');
    expect(prompt).toContain(
      'Complete post body with a late unique paragraph about the espresso machine.',
    );
    expect(prompt).toContain(
      'Low-scored comment body that the reviewer must still see.',
    );
    expect(prompt).toContain('Full link snapshot text the reviewer must see.');
    expect(prompt).toContain('media/a.jpg');
    expect(prompt).toContain('media/link.jpg');
    expect(prompt).toContain(
      'Nina (style warm): Welcome back to the rent conversation.',
    );
    expect(prompt).toContain(
      'Sam (style serious): The lease says fifty fifty.',
    );
    expect(prompt).toContain('Prior blocking issue.');
    expect(prompt).toContain('same standard every round');
  });

  it('does not include writer outline, hidden reasoning, gate scores or review JSON', () => {
    const prompt = buildReviewPrompt(request, turns, [
      { issues: [{ severity: 'should_fix', issue: 'Fix it.' }] },
    ]);

    expect(prompt).not.toContain('STEP 1');
    expect(prompt).not.toContain('HIDDEN_OUTLINE');
    expect(prompt).not.toContain('HIDDEN_REASONING');
    expect(prompt).not.toMatch(/quality[_ ]?score/i);
    expect(prompt).not.toMatch(/gate[_ ]?(score|reason)/i);
    expect(prompt).not.toContain('"verdict"');
    expect(prompt).not.toContain('"score"');
  });

  it('says when there are no prior reviews', () => {
    expect(buildReviewPrompt(request, turns, [])).toContain('No prior reviews');
  });
});
