import type { StoryMaterial } from '../../story/types/story.types';
import type { ScriptRequest } from '../types/script.types';
import {
  CALL_IN_OUTLINE_SYSTEM_PROMPT,
  CALL_IN_WRITER_SYSTEM_PROMPT,
  NEWS_WRITER_SYSTEM_PROMPT,
  buildOutlinePrompt,
  buildScriptPrompt,
  writerSystemPromptFor,
  writerPromptVersionFor,
} from './writer-prompts';

const story: StoryMaterial = {
  id: 'story-writer-1',
  kind: 'call_in',
  title: 'Roommate rent split',
  score: 91,
  items: [
    {
      itemKind: 'reddit_post',
      itemId: 'post-writer-1',
      sourceKind: 'reddit',
      sourceId: 'sub-1',
      sourceName: 'r/rentdrama',
      title: 'Roommate wants 70% of the rent',
      url: 'https://reddit.com/r/rentdrama/post-writer-1',
      author: 'op-author',
      score: 42,
      publishedAt: new Date('2026-12-15T10:00:00.000Z'),
      payload: {
        postKind: 'link',
        body: 'Complete post body with the late paragraph about the espresso machine.',
        comments: [
          {
            id: 'c1',
            redditId: 'r-c1',
            author: 'commenter',
            body: 'Low-scored comment body the writer must see in full.',
            score: -5,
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
          text: 'Full link snapshot text the writer must see.',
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

const newsStory: StoryMaterial = {
  id: 'story-news-writer-1',
  kind: 'news_roundup',
  title: 'Harbor bridge closure',
  score: 80,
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
        summary: 'Complete article summary about the harbor bridge closure.',
        content:
          'Complete article content with the late detail about extra ferry boats.',
        publication: 'Harbor Gazette',
        link: 'https://news.example/bridge',
        linkSnapshot: null,
        media: [],
      },
    },
  ],
};

const callInRequest: ScriptRequest = {
  slot: {
    id: 'slot-1',
    kind: 'call_in',
    durationSeconds: 60,
    focus: 'Rent fairness',
  },
  stories: [story],
  continuityDirective: '[welcome-back] Continue naturally after the break.',
};

const newsRequest: ScriptRequest = {
  slot: {
    id: 'slot-news-1',
    kind: 'news_roundup',
    durationSeconds: 60,
  },
  stories: [newsStory],
  continuityDirective: '[open-the-show] Start the hour.',
};

const review = {
  issues: [
    {
      severity: 'hard_blocker' as const,
      issue: 'The credit names the wrong publication.',
      suggestion: 'Credit Harbor Gazette.',
      storyId: 'story-writer-1',
    },
  ],
};

describe('writer prompts', () => {
  it('uses a different complete instruction set for outline, call-in dialogue and news', () => {
    expect(CALL_IN_OUTLINE_SYSTEM_PROMPT).not.toBe(
      CALL_IN_WRITER_SYSTEM_PROMPT,
    );
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).not.toBe(NEWS_WRITER_SYSTEM_PROMPT);
    expect(CALL_IN_OUTLINE_SYSTEM_PROMPT).toContain('call-in outline');
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).toContain('call-in dialogue');
    expect(NEWS_WRITER_SYSTEM_PROMPT).toContain('Bob is the only speaker');
    expect(writerSystemPromptFor('call_in')).toBe(CALL_IN_WRITER_SYSTEM_PROMPT);
    expect(writerSystemPromptFor('news_roundup')).toBe(
      NEWS_WRITER_SYSTEM_PROMPT,
    );
    expect(writerPromptVersionFor('call_in')).toContain('v3');
    expect(writerPromptVersionFor('news_roundup')).toContain('v4');
    expect(NEWS_WRITER_SYSTEM_PROMPT).toContain(
      'Name the source before the claim',
    );
    expect(NEWS_WRITER_SYSTEM_PROMPT).not.toContain('Answer the previous line');
    expect(NEWS_WRITER_SYSTEM_PROMPT).not.toContain('One move per turn');
  });

  it('builds a call-in outline task with the four sections and no schema JSON or cast rules', () => {
    const prompt = buildOutlinePrompt(callInRequest);

    for (const fragment of [
      'call_in',
      '60',
      'Rent fairness',
      'Continue naturally after the break.',
      'Complete post body with the late paragraph about the espresso machine.',
      'Low-scored comment body the writer must see in full.',
      'Full link snapshot text the writer must see.',
      'media/a.jpg',
      'media/link.jpg',
      'Nina, Sam, Caller',
      'STEP 1',
      'STEP 2',
      'STEP 3',
      'STEP 4',
    ]) {
      expect(prompt).toContain(fragment);
    }
    expect(prompt).not.toContain('{"outline"');
    expect(prompt).not.toContain('word budget');
  });

  it('builds a dialogue task with the outline, complete material and allowed speakers', () => {
    const prompt = buildScriptPrompt({
      request: callInRequest,
      outline: '# OUTLINE\n## STEP 1: Intro\nHIDDEN_OUTLINE',
    });

    expect(prompt).toContain('# OUTLINE\n## STEP 1: Intro\nHIDDEN_OUTLINE');
    expect(prompt).toContain('Target 150 spoken words for 60 seconds');
    expect(prompt).toContain('allowed 75-225');
    expect(prompt).toContain(
      'Complete post body with the late paragraph about the espresso machine.',
    );
    expect(prompt).toContain('Nina, Sam, Caller');
    expect(prompt).toContain('Continuity directive');
    expect(prompt).not.toContain('{"turns"');
  });

  it('builds a news task for Bob only and never mentions Reporter', () => {
    const prompt = buildScriptPrompt({ request: newsRequest });

    expect(prompt).toContain(
      'Complete article summary about the harbor bridge closure.',
    );
    expect(prompt).toContain('Harbor Gazette');
    expect(prompt).toContain('Bob');
    expect(prompt).toContain('Target 150 spoken words for 60 seconds');
    expect(prompt).toContain(
      'every contested claim names its source before the claim',
    );
    expect(prompt).not.toContain('Reporter');
    expect(prompt).not.toContain('story-writer-1');
  });

  it('builds a rewrite task from the current draft and a readable revision brief, not raw review JSON', () => {
    const prompt = buildScriptPrompt({
      request: callInRequest,
      outline: '## STEP 1\n## STEP 2\n## STEP 3\n## STEP 4',
      currentDraft: [
        { speaker: 'Nina', text: 'Hello.', delivery: { style: 'warm' } },
      ],
      review,
    });

    expect(prompt).toContain('Nina (style warm): Hello.');
    expect(prompt).toContain('Hard blockers — must fix');
    expect(prompt).toContain('The credit names the wrong publication.');
    expect(prompt).toContain('Credit Harbor Gazette.');
    expect(prompt).toContain('Roommate rent split');
    expect(prompt).not.toContain('"verdict"');
    expect(prompt).not.toContain('"score"');
    expect(prompt).not.toContain('"issues"');
  });

  it('attaches a repair note with the rejected answer', () => {
    const prompt = buildScriptPrompt({
      request: newsRequest,
      repair: {
        reason: 'speaker "Dave" is not allowed',
        rejectedOutput: 'Dave: Wrong cast.',
      },
    });

    expect(prompt).toContain('rejected');
    expect(prompt).toContain('speaker "Dave" is not allowed');
    expect(prompt).toContain('Dave: Wrong cast.');
  });
});
