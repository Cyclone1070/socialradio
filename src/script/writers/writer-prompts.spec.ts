import type { StoryMaterial } from '../../story/types/story.types';
import type { ScriptRequest } from '../types/script.types';
import {
  CALL_IN_WRITER_PROMPT_VERSION,
  CALL_IN_WRITER_SYSTEM_PROMPT,
  NEWS_WRITER_PROMPT_VERSION,
  NEWS_WRITER_SYSTEM_PROMPT,
  buildCallInDialoguePrompt,
  buildCallInOutlinePrompt,
  buildNewsScriptPrompt,
  buildRewritePrompt,
  writerPromptVersionFor,
  writerSystemPromptFor,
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
    allowFieldReporter: false,
  },
  stories: [story],
  continuityDirective: '[welcome-back] Continue naturally after the break.',
};

const newsRequest: ScriptRequest = {
  slot: {
    id: 'slot-news-1',
    kind: 'news_roundup',
    durationSeconds: 60,
    allowFieldReporter: true,
  },
  stories: [newsStory],
  reporterStoryId: 'story-news-writer-1',
  continuityDirective: '[open-the-show] Start the hour.',
};

const review = {
  verdict: 'needs_revision' as const,
  score: 45,
  issues: [
    {
      severity: 'blocking' as const,
      issue: 'The credit names the wrong publication.',
      suggestion: 'Credit Harbor Gazette.',
    },
  ],
};

describe('writer prompts', () => {
  it('locks the call-in cast to Nina, Sam and Caller', () => {
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).toContain('Nina');
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).toContain('Sam');
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).toContain('Caller');
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).not.toContain('Dave');
    expect(CALL_IN_WRITER_SYSTEM_PROMPT).not.toContain('Sarah');
    expect(CALL_IN_WRITER_PROMPT_VERSION).toBe('call-in-writer-v1');
    expect(writerSystemPromptFor('call_in')).toBe(CALL_IN_WRITER_SYSTEM_PROMPT);
    expect(writerPromptVersionFor('call_in')).toBe(
      CALL_IN_WRITER_PROMPT_VERSION,
    );
  });

  it('locks the news cast to Bob and Reporter', () => {
    expect(NEWS_WRITER_SYSTEM_PROMPT).toContain('Bob');
    expect(NEWS_WRITER_SYSTEM_PROMPT).toContain('Reporter');
    expect(NEWS_WRITER_SYSTEM_PROMPT).not.toContain('Nina');
    expect(NEWS_WRITER_SYSTEM_PROMPT).not.toContain('Caller');
    expect(NEWS_WRITER_PROMPT_VERSION).toBe('news-writer-v1');
    expect(writerSystemPromptFor('news_roundup')).toBe(
      NEWS_WRITER_SYSTEM_PROMPT,
    );
  });

  it('puts the slot brief, complete material and continuity in the call-in outline prompt', () => {
    const prompt = buildCallInOutlinePrompt(callInRequest);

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
      'STEP 1',
    ]) {
      expect(prompt).toContain(fragment);
    }
  });

  it('puts the outline and complete material in the call-in dialogue prompt', () => {
    const prompt = buildCallInDialoguePrompt(
      callInRequest,
      '# OUTLINE\n## STEP 1: Intro\nHIDDEN_OUTLINE',
    );

    expect(prompt).toContain('# OUTLINE\n## STEP 1: Intro\nHIDDEN_OUTLINE');
    expect(prompt).toContain(
      'Complete post body with the late paragraph about the espresso machine.',
    );
    expect(prompt).toContain(
      'Low-scored comment body the writer must see in full.',
    );
    expect(prompt).toContain('Continuity directive');
  });

  it('puts the reporter story context in the news prompt', () => {
    const prompt = buildNewsScriptPrompt(newsRequest);

    expect(prompt).toContain(
      'Complete article summary about the harbor bridge closure.',
    );
    expect(prompt).toContain(
      'Complete article content with the late detail about extra ferry boats.',
    );
    expect(prompt).toContain('Harbor Gazette');
    expect(prompt).toContain('Reporter story: story-news-writer-1');
    expect(prompt).toContain('Start the hour.');
  });

  it('never includes an unpicked story in a writer prompt', () => {
    const prompt = buildNewsScriptPrompt(newsRequest);
    expect(prompt).not.toContain('story-writer-1');
    expect(prompt).not.toContain('r/rentdrama');
  });

  it('passes review issues into the rewrite prompt', () => {
    const prompt = buildRewritePrompt(newsRequest, review);

    expect(prompt).toContain('The credit names the wrong publication.');
    expect(prompt).toContain('needs_revision');
    expect(prompt).toContain('45');
    expect(prompt).toContain('complete revised script');
  });

  it('attaches a repair note with the rejected output', () => {
    const prompt = buildNewsScriptPrompt(newsRequest, {
      reason: 'speaker "Dave" is not allowed',
      rejectedOutput: 'Dave: Wrong cast.',
    });

    expect(prompt).toContain('rejected');
    expect(prompt).toContain('speaker "Dave" is not allowed');
    expect(prompt).toContain('Dave: Wrong cast.');
  });
});
