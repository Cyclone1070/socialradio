import type { StoryMaterial } from '../story/types/story.types';
import type { ScriptRequest } from './types/script.types';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterial,
  formatStoryMaterials,
} from './script-prompt-material';
import { formatTurns } from './script-prompt-render';

const fullStory: StoryMaterial = {
  id: 'story-full-1',
  kind: 'call_in',
  title: 'Roommate rent split',
  score: 77,
  items: [
    {
      itemKind: 'reddit_post',
      itemId: 'post-full-1',
      sourceKind: 'reddit',
      sourceId: 'sub-1',
      sourceName: 'r/rentdrama',
      title: 'Roommate wants 70% of the rent',
      url: 'https://reddit.com/r/rentdrama/post-full-1',
      author: 'op-author',
      score: 42,
      publishedAt: new Date('2026-12-15T10:00:00.000Z'),
      payload: {
        postKind: 'link',
        body: 'Opening paragraph of the full post body.\n\nLate final paragraph with the unique detail about the espresso machine.',
        comments: [
          {
            id: 'comment-1',
            redditId: 'reddit-comment-1',
            author: 'top-commenter',
            body: 'Top comment body with a strong argument.',
            score: 250,
            publishedAt: '2026-12-15T11:00:00.000Z',
            parentRedditId: null,
            isOp: false,
          },
          {
            id: 'comment-2',
            redditId: 'reddit-comment-2',
            author: 'low-score-commenter',
            body: 'Low-scored comment body that must still be included in full.',
            score: -4,
            publishedAt: '2026-12-15T12:00:00.000Z',
            parentRedditId: 'reddit-comment-1',
            isOp: false,
          },
          {
            id: 'comment-3',
            redditId: 'reddit-comment-3',
            author: 'op-author',
            body: 'Caller reply body with extra context.',
            score: 6,
            publishedAt: '2026-12-15T13:00:00.000Z',
            parentRedditId: 'reddit-comment-1',
            isOp: true,
          },
        ],
        linkSnapshot: {
          status: 'ok',
          canonicalUrl: 'https://example.com/lease-guide',
          finalUrl: 'https://example.com/lease-guide?ref=reddit',
          title: 'Lease guide title',
          siteName: 'Example Legal',
          author: 'Jane Writer',
          publishedAt: '2026-12-14T09:00:00.000Z',
          text: 'Full link snapshot text about how lease splits work in shared apartments.',
          truncated: false,
          images: [
            {
              position: 0,
              storedPath: 'media/link-image-0.jpg',
              sha256: 'link-sha-0',
              width: 800,
              height: 600,
              caption: 'Lease split chart',
              fetchStatus: 'stored',
            },
          ],
          failureCode: null,
          contentHash: 'link-content-hash',
        },
        media: [
          {
            id: 'media-1',
            position: 0,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/first.jpg',
            storedPath: 'media/first.jpg',
            sha256: 'sha-first',
            width: 1200,
            height: 900,
            fetchStatus: 'stored',
          },
          {
            id: 'media-2',
            position: 1,
            mediaKind: 'image',
            sourceUrl: 'https://i.redd.it/second.jpg',
            storedPath: 'media/second.jpg',
            sha256: 'sha-second',
            width: 640,
            height: 480,
            fetchStatus: 'stored',
          },
        ],
      },
    },
  ],
};

const rssStory: StoryMaterial = {
  id: 'story-rss-1',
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
      author: 'Staff Reporter',
      score: null,
      publishedAt: new Date('2026-12-16T08:00:00.000Z'),
      payload: {
        summary: 'Complete article summary about the harbor bridge closure.',
        content:
          'Complete article content with the late detail about extra ferry boats.',
        publication: 'Harbor Gazette',
        link: 'https://news.example/bridge',
        linkSnapshot: null,
        media: [
          {
            id: 'rss-media-1',
            position: 0,
            mediaKind: 'image',
            sourceUrl: 'https://news.example/bridge.jpg',
            storedPath: 'media/bridge.jpg',
            sha256: 'sha-bridge',
            width: 1024,
            height: 768,
            fetchStatus: 'stored',
          },
        ],
      },
    },
  ],
};

function request(overrides: Partial<ScriptRequest> = {}): ScriptRequest {
  return {
    slot: {
      id: 'slot-1',
      kind: 'call_in',
      durationSeconds: 900,
      focus: 'Rent fairness',
    },
    stories: [fullStory],
    continuityDirective: '[welcome-back] Continue the rent conversation.',
    ...overrides,
  };
}

describe('prompt material formatting', () => {
  it('includes all story text, comments, link snapshot and media references', () => {
    const text = formatStoryMaterial(fullStory);

    for (const fragment of [
      'story-full-1',
      'Roommate rent split',
      'Opening paragraph of the full post body.',
      'Late final paragraph with the unique detail about the espresso machine.',
      'Top comment body with a strong argument.',
      'Low-scored comment body that must still be included in full.',
      'Caller reply body with extra context.',
      'Full link snapshot text about how lease splits work in shared apartments.',
      'media/link-image-0.jpg',
      'link-sha-0',
      'Lease split chart',
      'media/first.jpg',
      'sha-first',
      'media/second.jpg',
      'sha-second',
      'https://i.redd.it/second.jpg',
    ]) {
      expect(text).toContain(fragment);
    }
    expect(text.indexOf('media/first.jpg')).toBeLessThan(
      text.indexOf('media/second.jpg'),
    );
  });

  it('includes complete RSS article material and media', () => {
    const text = formatStoryMaterial(rssStory);

    for (const fragment of [
      'Complete article summary about the harbor bridge closure.',
      'Complete article content with the late detail about extra ferry boats.',
      'Harbor Gazette',
      'https://news.example/bridge',
      'media/bridge.jpg',
      'sha-bridge',
    ]) {
      expect(text).toContain(fragment);
    }
  });

  it('does not include the gate score or unpicked stories', () => {
    const text = formatStoryMaterials(request({ stories: [fullStory] }));

    expect(text).not.toContain('story-rss-1');
    expect(text).not.toContain('Harbor Gazette');
    expect(text).not.toMatch(/\b77\b/);
  });

  it('formats the slot brief with kind, duration, focus and continuity but no old rules or word counts', () => {
    const brief = formatSlotBrief(request());

    expect(brief).toContain('call_in');
    expect(brief).toContain('900');
    expect(brief).toContain('Rent fairness');
    expect(brief).toContain('welcome-back');
    expect(brief).toContain('Continue the rent conversation.');
    expect(brief).not.toContain('2250');
    expect(brief).not.toMatch(/field reporter/i);
    expect(brief).not.toMatch(/target spoken words/i);
  });

  it('passes allowed speakers as data, not cast rules', () => {
    expect(formatAllowedSpeakers(request())).toContain('Nina, Sam, Caller');
  });

  it('formats dialogue turns with speaker, style and optional pace prefixes', () => {
    expect(
      formatTurns([
        { speaker: 'Nina', text: 'Hello.', delivery: { style: 'warm' } },
        {
          speaker: 'Sam',
          text: 'Hi.',
          delivery: { style: 'wry', pace: 'slow' },
        },
      ]),
    ).toBe('Nina (style warm): Hello.\nSam (style wry, pace slow): Hi.');
  });
});
