import type { StoryMaterial } from '../../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
  buildReviewPrompt,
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
    allowFieldReporter: false,
  },
  stories: [story],
  continuityDirective: '[welcome-back] Continue naturally after the break.',
};

const turns: ScriptTurn[] = [
  { speaker: 'Nina', text: 'Welcome back to the rent conversation.' },
  { speaker: 'Sam', text: 'The lease says fifty fifty.' },
];

describe('reviewer prompts', () => {
  it('keeps a fixed system prompt that forbids tools and fixes the output schema', () => {
    expect(REVIEWER_SYSTEM_PROMPT).toContain('no tools');
    expect(REVIEWER_SYSTEM_PROMPT).toContain('satisfied');
    expect(REVIEWER_SYSTEM_PROMPT).toContain('needs_revision');
    expect(REVIEWER_SYSTEM_PROMPT).toContain('blocking');
    expect(REVIEWER_SYSTEM_PROMPT).toContain('non_blocking');
    expect(REVIEWER_PROMPT_VERSION).toBe('reviewer-v1');
  });

  it('includes slot brief, complete material, full script and prior reviews', () => {
    const priorReview = {
      verdict: 'needs_revision' as const,
      score: 40,
      issues: [
        { severity: 'blocking' as const, issue: 'Prior blocking issue.' },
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
    expect(prompt).toContain('Nina: Welcome back to the rent conversation.');
    expect(prompt).toContain('Sam: The lease says fifty fifty.');
    expect(prompt).toContain('Prior blocking issue.');
  });

  it('does not include writer outline, hidden reasoning or story/gate/match scores', () => {
    const prompt = buildReviewPrompt(request, turns, [
      {
        verdict: 'needs_revision',
        score: 40,
        issues: [{ severity: 'blocking', issue: 'Fix it.' }],
      },
    ]);

    expect(prompt).not.toContain('STEP 1');
    expect(prompt).not.toContain('HIDDEN_OUTLINE');
    expect(prompt).not.toContain('HIDDEN_REASONING');
    expect(prompt).not.toMatch(/quality[_ ]?score/i);
    expect(prompt).not.toMatch(/gate[_ ]?(score|reason)/i);
    expect(prompt).not.toContain('"score":84');
  });

  it('says when there are no prior reviews', () => {
    expect(buildReviewPrompt(request, turns, [])).toContain('No prior reviews');
  });
});
