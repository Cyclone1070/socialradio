import type { LinkSnapshot } from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import type {
  RedditStoryItemPayload,
  StoryGateRequest,
  StoryItemMaterial,
  StoryKind,
} from '../types/story.types';
import {
  STORY_GATE_EXPECTED_ITEM_KIND,
  STORY_GATE_MIN_MATERIAL_CHARS,
  STORY_GATE_MIN_TITLE_CHARS,
  STORY_GATE_PROMPT_VERSION,
  buildStoryGatePrompt,
  countStoryGateMaterialChars,
  evaluateStoryGatePrechecks,
  isUsableHttpLink,
} from './story-gate.prompt';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const FUTURE = new Date(NOW.getTime() + 60 * 60 * 1000);
const LONG_TITLE = 'A substantive story title for the gate';

function makeSnapshot(overrides: Partial<LinkSnapshot> = {}): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: 'https://example.com/canonical',
    finalUrl: 'https://example.com/final',
    title: 'Linked page title',
    siteName: 'Example News',
    author: 'Jane Reporter',
    publishedAt: '2026-12-16T10:00:00.000Z',
    text: 'Complete link snapshot text.',
    truncated: false,
    images: [],
    failureCode: null,
    contentHash: 'snapshot-hash',
    ...overrides,
  };
}

function makeMedia(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://cdn.example.com/photo.jpg',
    storedPath: 'media/photo.jpg',
    sha256: 'a'.repeat(64),
    width: 1200,
    height: 800,
    fetchStatus: 'stored',
    ...overrides,
  };
}

function makeComment(
  index: number,
  body: string,
  author = 'commenter' + index,
): RedditStoryItemPayload['comments'][number] {
  return {
    id: 'comment-' + index,
    redditId: 'reddit-comment-' + index,
    author,
    body,
    score: index,
    publishedAt: '2026-12-16T10:0' + index + ':00.000Z',
    parentRedditId: null,
    isOp: index === 0,
  };
}

interface RedditItemOptions {
  itemId?: string;
  title?: string;
  url?: string;
  author?: string | null;
  sourceName?: string;
  body?: string;
  comments?: RedditStoryItemPayload['comments'];
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

function redditItem(options: RedditItemOptions = {}): StoryItemMaterial {
  return {
    itemKind: 'reddit_post',
    itemId: options.itemId ?? 'reddit-item-1',
    sourceKind: 'reddit',
    sourceId: 'subreddit-1',
    sourceName: options.sourceName ?? 'r/programming',
    title: options.title ?? 'A collected Reddit post title',
    url:
      options.url ?? 'https://www.reddit.com/r/programming/comments/abc/post/',
    author: options.author === undefined ? 'original_poster' : options.author,
    score: 1234,
    publishedAt: new Date('2026-12-16T09:00:00.000Z'),
    payload: {
      postKind: 'text',
      body:
        options.body ??
        'The post body explains the real stakes and concrete details. '.repeat(
          12,
        ),
      comments: options.comments ?? [
        makeComment(1, 'First complete comment body.'),
        makeComment(2, 'Second complete comment body.'),
      ],
      linkSnapshot:
        options.linkSnapshot === undefined
          ? makeSnapshot()
          : options.linkSnapshot,
      media: options.media ?? [makeMedia()],
    },
  };
}

interface RssItemOptions {
  itemId?: string;
  title?: string;
  url?: string;
  author?: string | null;
  sourceName?: string;
  summary?: string;
  content?: string | null;
  publication?: string;
  linkSnapshot?: LinkSnapshot | null;
  media?: PostMediaData[];
}

function rssItem(options: RssItemOptions = {}): StoryItemMaterial {
  const url = options.url ?? 'https://example.com/news/story';
  return {
    itemKind: 'rss_article',
    itemId: options.itemId ?? 'rss-item-1',
    sourceKind: 'rss',
    sourceId: 'feed-1',
    sourceName: options.sourceName ?? 'Example Feed',
    title: options.title ?? 'A collected RSS article title',
    url,
    author: options.author === undefined ? 'Reporter Name' : options.author,
    score: null,
    publishedAt: new Date('2026-12-16T08:00:00.000Z'),
    payload: {
      summary:
        options.summary ??
        'The RSS summary explains the important recent development. '.repeat(8),
      content:
        options.content === undefined
          ? 'The full RSS content adds clear named-publication detail. '.repeat(
              6,
            )
          : options.content,
      publication: options.publication ?? 'Wed, 16 Dec 2026 08:00:00 +0000',
      link: url,
      linkSnapshot:
        options.linkSnapshot === undefined
          ? makeSnapshot()
          : options.linkSnapshot,
      media: options.media ?? [makeMedia({ mediaKind: 'image' })],
    },
  };
}

function makeRequest(
  kind: StoryKind,
  items: StoryItemMaterial[],
  overrides: { title?: string } = {},
): StoryGateRequest {
  return {
    storyId: 'story-1',
    kind,
    title: overrides.title ?? LONG_TITLE,
    materialVersion: 2,
    items,
  };
}

function runPrecheck(
  kind: StoryKind,
  items: StoryItemMaterial[],
  overrides: { title?: string; useByAt?: Date } = {},
  now = NOW,
) {
  return evaluateStoryGatePrechecks(
    {
      kind,
      title: overrides.title ?? LONG_TITLE,
      useByAt: overrides.useByAt ?? FUTURE,
      items,
    },
    now,
  );
}

describe('story gate prompt helpers and prechecks', () => {
  describe('constants', () => {
    it('exports the locked version, title minimum and kind minimums', () => {
      expect(STORY_GATE_PROMPT_VERSION).toBe('story-gate-v6');
      expect(STORY_GATE_MIN_TITLE_CHARS).toBe(20);
      expect(STORY_GATE_MIN_MATERIAL_CHARS).toEqual({
        news_roundup: 400,
        call_in: 600,
      });
      expect(STORY_GATE_EXPECTED_ITEM_KIND).toEqual({
        call_in: 'reddit_post',
        news_roundup: 'rss_article',
      });
    });
  });

  describe('isUsableHttpLink', () => {
    it.each([
      'https://example.com/story',
      'http://example.com/story?x=1',
      '  https://example.com/path  ',
    ])('accepts %s', (url) => {
      expect(isUsableHttpLink(url)).toBe(true);
    });

    it.each([
      'ftp://example.com/story',
      'mailto:editor@example.com',
      'javascript:alert(1)',
      'not a url',
      'https://',
      '',
      '   ',
    ])('rejects %s', (url) => {
      expect(isUsableHttpLink(url)).toBe(false);
    });

    it('rejects null and undefined', () => {
      expect(isUsableHttpLink(null)).toBe(false);
      expect(isUsableHttpLink(undefined)).toBe(false);
    });
  });

  describe('countStoryGateMaterialChars', () => {
    it('counts item titles, bodies and all comments, but not story title or link-snapshot text', () => {
      const comments = [
        makeComment(1, 'comment one'),
        makeComment(2, 'comment two is longer'),
      ];
      const snapshot = makeSnapshot({ text: 'snapshot text' });
      const item = redditItem({
        title: 'Item title',
        body: 'post body',
        comments,
        linkSnapshot: snapshot,
        media: [makeMedia({ sha256: 'f'.repeat(64), storedPath: 'ignored' })],
      });
      const request = makeRequest('call_in', [item], {
        title: 'Story title',
      });

      expect(countStoryGateMaterialChars(request)).toBe(
        'Item title'.length +
          'post body'.length +
          'comment one'.length +
          'comment two is longer'.length,
      );
    });

    it('counts RSS title, summary and content without nulls, but not story title or link-snapshot text', () => {
      const snapshot = makeSnapshot({ text: 'snapshot prose' });
      const item = rssItem({
        title: 'Article title',
        summary: 'summary prose',
        content: 'content prose',
        linkSnapshot: snapshot,
        media: [],
      });
      const request = makeRequest('news_roundup', [item], {
        title: 'Story title',
      });

      expect(countStoryGateMaterialChars(request)).toBe(
        'Article title'.length +
          'summary prose'.length +
          'content prose'.length,
      );

      expect(
        countStoryGateMaterialChars({
          title: '',
          items: [
            rssItem({
              title: '',
              summary: 'abc',
              content: null,
              linkSnapshot: null,
              media: [],
            }),
          ],
        }),
      ).toBe(3);
      expect(
        countStoryGateMaterialChars({
          title: '',
          items: [
            redditItem({
              title: '',
              body: 'abc',
              comments: [],
              linkSnapshot: null,
              media: [],
            }),
          ],
        }),
      ).toBe(3);
    });
  });

  describe('evaluateStoryGatePrechecks', () => {
    it('passes a complete fresh call-in with comments and snapshot text', () => {
      const result = runPrecheck('call_in', [redditItem()]);

      expect(result.ok).toBe(true);
      expect(result.failures).toEqual([]);
      expect(result.materialChars).toBeGreaterThanOrEqual(600);
    });

    it('passes a complete fresh news roundup', () => {
      const result = runPrecheck('news_roundup', [rssItem()]);

      expect(result.ok).toBe(true);
      expect(result.failures).toEqual([]);
      expect(result.materialChars).toBeGreaterThanOrEqual(400);
    });

    it('requires at least one included item', () => {
      const result = runPrecheck('call_in', []);

      expect(result.ok).toBe(false);
      expect(result.failures).toContain('no_included_items');
    });

    it('measures the trimmed title against the 20 character minimum', () => {
      const valid = redditItem();
      expect(
        runPrecheck('call_in', [valid], {
          title: '  ' + 't'.repeat(19) + '  ',
        }).failures,
      ).toContain('title_too_short');
      expect(
        runPrecheck('call_in', [valid], {
          title: '  ' + 't'.repeat(20) + '  ',
        }).ok,
      ).toBe(true);
    });

    it('rejects an included item whose kind does not match the story kind', () => {
      expect(runPrecheck('call_in', [rssItem()]).failures).toContain(
        'item_kind_mismatch',
      );
      expect(runPrecheck('news_roundup', [redditItem()]).failures).toContain(
        'item_kind_mismatch',
      );
    });

    it('rejects non-http(s) and unparseable item links', () => {
      for (const url of [
        'ftp://example.com/story',
        'not a url',
        'javascript:alert(1)',
        '',
      ]) {
        expect(
          runPrecheck('call_in', [redditItem({ url })]).failures,
        ).toContain('no_usable_link');
      }
    });

    it('passes when at least one included item has a usable http(s) link', () => {
      const result = runPrecheck('call_in', [
        redditItem({ itemId: 'bad', url: 'ftp://example.com/bad' }),
        redditItem({ itemId: 'good', url: 'https://example.com/good' }),
      ]);

      expect(result.ok).toBe(true);
    });

    it('requires a strict future useByAt', () => {
      const item = redditItem();
      expect(
        runPrecheck('call_in', [item], { useByAt: NOW }, NOW).failures,
      ).toContain('stale');
      expect(
        runPrecheck(
          'call_in',
          [item],
          { useByAt: new Date(NOW.getTime() - 1) },
          NOW,
        ).failures,
      ).toContain('stale');
      expect(
        runPrecheck(
          'call_in',
          [item],
          { useByAt: new Date(NOW.getTime() + 1) },
          NOW,
        ).ok,
      ).toBe(true);
    });

    it.each([
      ['news_roundup', 400],
      ['call_in', 600],
    ] as const)(
      'enforces the %s minimum material boundary at %d chars',
      (kind, minimum) => {
        const storyTitle = 'S'.repeat(STORY_GATE_MIN_TITLE_CHARS);
        const itemTitle = 'I'.repeat(10);
        const remainder = minimum - itemTitle.length;
        const makeItems = (length: number): StoryItemMaterial[] =>
          kind === 'news_roundup'
            ? [
                rssItem({
                  title: itemTitle,
                  summary: 'a'.repeat(length),
                  content: null,
                  linkSnapshot: null,
                  media: [],
                }),
              ]
            : [
                redditItem({
                  title: itemTitle,
                  body: 'b'.repeat(length),
                  comments: [],
                  linkSnapshot: null,
                  media: [],
                }),
              ];

        const passes = evaluateStoryGatePrechecks(
          {
            kind,
            title: storyTitle,
            useByAt: FUTURE,
            items: makeItems(remainder),
          },
          NOW,
        );
        const fails = evaluateStoryGatePrechecks(
          {
            kind,
            title: storyTitle,
            useByAt: FUTURE,
            items: makeItems(remainder - 1),
          },
          NOW,
        );

        expect(passes.materialChars).toBe(minimum);
        expect(passes.ok).toBe(true);
        expect(fails.materialChars).toBe(minimum - 1);
        expect(fails.ok).toBe(false);
        expect(fails.failures).toContain('insufficient_material');
      },
    );

    it('counts all comment bodies toward the call-in minimum; link snapshot does not count', () => {
      const storyTitle = 'S'.repeat(STORY_GATE_MIN_TITLE_CHARS);
      const itemTitle = 'I'.repeat(10);
      const item = redditItem({
        title: itemTitle,
        body: 'b'.repeat(60),
        comments: [
          makeComment(
            1,
            'c'.repeat(
              STORY_GATE_MIN_MATERIAL_CHARS.call_in - itemTitle.length - 60,
            ),
          ),
        ],
        linkSnapshot: makeSnapshot({ text: 'l'.repeat(40) }),
        media: [],
      });

      const result = evaluateStoryGatePrechecks(
        { kind: 'call_in', title: storyTitle, useByAt: FUTURE, items: [item] },
        NOW,
      );

      expect(result.materialChars).toBe(STORY_GATE_MIN_MATERIAL_CHARS.call_in);
      expect(result.ok).toBe(true);
    });

    it('does not let link-snapshot text satisfy the minimum gate state', () => {
      const item = redditItem({
        title: 'I'.repeat(10),
        body: 'b'.repeat(60),
        comments: [],
        linkSnapshot: makeSnapshot({ text: 'l'.repeat(1000) }),
        media: [],
      });
      const result = evaluateStoryGatePrechecks(
        {
          kind: 'call_in',
          title: 'S'.repeat(STORY_GATE_MIN_TITLE_CHARS),
          useByAt: FUTURE,
          items: [item],
        },
        NOW,
      );
      expect(result.materialChars).toBe(70);
      expect(result.failures).toContain('insufficient_material');
    });
  });

  describe('buildStoryGatePrompt', () => {
    it('omits stored image paths and other metadata from the state', () => {
      const snapshot = makeSnapshot({
        images: [
          {
            position: 0,
            storedPath: 'reddit/images/linked.png',
            sha256: 'b'.repeat(64),
            width: 1200,
            height: 800,
            caption: 'Linked picture',
            fetchStatus: 'stored',
          },
          {
            position: 1,
            storedPath: 'reddit/images/failed.png',
            sha256: null,
            width: null,
            height: null,
            caption: null,
            fetchStatus: 'failed',
          },
        ],
      });
      const request = makeRequest('call_in', [
        redditItem({
          linkSnapshot: snapshot,
          media: [
            makeMedia({
              id: 'media-photo',
              position: 0,
              storedPath: 'reddit/images/photo.jpg',
            }),
            makeMedia({
              id: 'media-video',
              position: 1,
              mediaKind: 'video',
              storedPath: null,
              fetchStatus: 'metadata_only',
            }),
            makeMedia({
              id: 'media-preview',
              position: 2,
              mediaKind: 'link_preview',
              storedPath: 'reddit/images/preview.webp',
            }),
            makeMedia({
              id: 'media-duplicate',
              position: 3,
              storedPath: 'reddit/images/photo.jpg',
            }),
          ],
        }),
      ]);

      const prompt = buildStoryGatePrompt(request);

      expect(prompt.state).not.toContain('reddit/images/photo.jpg');
      expect(prompt.state).not.toContain('reddit/images/linked.png');
      expect(prompt.state).not.toContain('reddit/images/preview.webp');
    });

    it('asks one Jev Noul question with yes and no criteria for each kind', () => {
      const news = buildStoryGatePrompt(
        makeRequest('news_roundup', [rssItem()]),
      );
      const callIn = buildStoryGatePrompt(makeRequest('call_in', []));
      expect(news.questions.good_seed.type).toBe('noul');
      expect(callIn.questions.good_seed.type).toBe('noul');
      expect(news.questions.good_seed).not.toBe(callIn.questions.good_seed);
      expect(callIn.questions.good_seed.instructions).toContain(
        'two hosts and one caller',
      );
      expect(news.questions.good_seed.instructions).toContain('single-voice');
      expect(callIn.questions.good_seed.criteria.true).toContain(
        'compelling call-in',
      );
      expect(callIn.questions.good_seed.criteria.false).toContain(
        'no plausible way',
      );
      expect(news.questions.good_seed.criteria.true).toContain(
        'compelling news roundup',
      );
      expect(news.questions.good_seed.criteria.false).toContain(
        'no plausible way',
      );
      for (const prompt of [news, callIn]) {
        expect(prompt.questions.good_seed.criteria.true).toContain(
          'with expansion',
        );
        expect(prompt.questions.good_seed.criteria.false).toContain(
          'even with expansion',
        );
      }
      for (const prompt of [news, callIn]) {
        expect(prompt.questions.good_seed.instructions).toContain(
          'Could a writer turn this material',
        );
        expect(prompt.questions.good_seed.instructions).toContain(
          'by adding context, scenes and detail',
        );
        expect(prompt.questions.good_seed.criteria.true.length).toBeGreaterThan(
          0,
        );
        expect(
          prompt.questions.good_seed.criteria.false.length,
        ).toBeGreaterThan(0);
        expect(JSON.stringify(prompt)).not.toMatch(
          /reasonCodes|verdict|score/i,
        );
      }
    });

    it('includes the post title, body and all comment bodies, not metadata', () => {
      const longBody = 'BODY_START ' + 'body detail '.repeat(500) + 'BODY_END';
      const comments = [
        makeComment(
          1,
          'COMMENT_ONE ' + 'first comment text '.repeat(60) + 'END_ONE',
          'alice',
        ),
        makeComment(
          2,
          'COMMENT_TWO ' + 'second comment text '.repeat(60) + 'END_TWO',
          'bob',
        ),
        makeComment(
          3,
          'COMMENT_THREE ' + 'third comment text '.repeat(60) + 'END_THREE',
          'carol',
        ),
        makeComment(
          4,
          'COMMENT_FOUR ' + 'fourth comment text '.repeat(60) + 'END_FOUR',
          'dave',
        ),
        makeComment(5, 'COMMENT_FIVE END_FIVE', 'erin'),
      ];
      const snapshotText =
        'SNAPSHOT_START ' + 'snapshot prose '.repeat(300) + 'SNAPSHOT_END';
      const media = makeMedia({
        storedPath: 'media/call-in-photo.jpg',
        sha256: 'b'.repeat(64),
        width: 1600,
        height: 900,
      });
      const request = makeRequest('call_in', [
        redditItem({
          title: 'Unique Reddit item title',
          sourceName: 'r/uniqueposts',
          body: longBody,
          comments,
          linkSnapshot: makeSnapshot({
            text: snapshotText,
            canonicalUrl: 'https://example.com/snapshot-link',
            images: [
              {
                position: 0,
                storedPath: 'media/snapshot-image.png',
                sha256: 'c'.repeat(64),
                width: 640,
                height: 480,
                caption: 'Snapshot caption',
                fetchStatus: 'stored',
              },
            ],
          }),
          media: [media],
        }),
      ]);

      const { state } = buildStoryGatePrompt(request);

      expect(state).not.toContain('Kind:');
      expect(state).not.toContain('Material version');
      expect(state).not.toContain(LONG_TITLE);
      expect(state).toContain('Unique Reddit item title');
      expect(state).not.toContain('r/uniqueposts');
      expect(state).not.toContain('2026-12-16T09:00:00.000Z');
      expect(state).toContain(longBody);
      for (const comment of comments) {
        expect(state).not.toContain(comment.author ?? '');
        expect(state).toContain(comment.body);
      }
      expect(state).not.toContain(snapshotText);
      expect(state).not.toContain('https://');
      expect(state).not.toContain('media/');
      expect(state).not.toContain('b'.repeat(64));
    });

    it('includes labeled article title, summary and content, not metadata', () => {
      const summary =
        'RSS_SUMMARY_START ' + 'summary words '.repeat(150) + 'RSS_SUMMARY_END';
      const content =
        'RSS_CONTENT_START ' + 'content words '.repeat(250) + 'RSS_CONTENT_END';
      const snapshotText =
        'RSS_SNAPSHOT_START ' +
        'snapshot words '.repeat(120) +
        'RSS_SNAPSHOT_END';
      const request = makeRequest('news_roundup', [
        rssItem({
          title: 'Unique news article title',
          sourceName: 'Unique News Feed',
          summary,
          content,
          publication: 'Wed, 16 Dec 2026 08:00:00 +0000',
          linkSnapshot: makeSnapshot({ text: snapshotText }),
          media: [makeMedia({ storedPath: 'media/news-photo.jpg' })],
        }),
      ]);

      const { state } = buildStoryGatePrompt(request);

      expect(state).not.toContain('Kind:');
      expect(state).not.toContain('Material version');
      expect(state).not.toContain(LONG_TITLE);
      expect(state).toContain('Article 1');
      expect(state).toContain('Title: Unique news article title');
      expect(state).toContain('Summary: ' + summary);
      expect(state).toContain('Content: ' + content);
      expect(state).not.toContain('Unique News Feed');
      expect(state).not.toContain('2026-12-16T08:00:00.000Z');
      expect(state).not.toContain('Wed, 16 Dec 2026 08:00:00 +0000');
      expect(state).toContain(summary);
      expect(state).toContain(content);
      expect(state).not.toContain(snapshotText);
      expect(state).not.toContain('media/');
      expect(state).not.toContain('reporterSuitable');
    });

    it('includes every included item and no other story or digest content', () => {
      const request = makeRequest('news_roundup', [
        rssItem({ itemId: 'a', title: 'First included article' }),
        rssItem({ itemId: 'b', title: 'Second included article' }),
      ]);

      const { state } = buildStoryGatePrompt(request);

      expect(state).toContain('First included article');
      expect(state).toContain('Second included article');
      expect(state).not.toContain('rejected story');
      expect(state).not.toContain('model digest');
    });

    it('preserves comment reply order and OP marks without adding metadata', () => {
      const comments = [
        { ...makeComment(1, 'root comment', 'alice'), isOp: true },
        {
          ...makeComment(2, 'first reply'),
          parentRedditId: 'reddit-comment-1',
        },
        {
          ...makeComment(3, 'nested reply\ncontinued reply line'),
          parentRedditId: 'reddit-comment-2',
        },
        { ...makeComment(4, 'second root') },
      ];
      const { state } = buildStoryGatePrompt(
        makeRequest('call_in', [redditItem({ comments })]),
      );
      const commentsText = state.slice(state.indexOf('Comments:'));

      expect(commentsText).toContain('Comment 1 [OP]: root comment');
      expect(commentsText).toContain('\n  Comment 2: first reply');
      expect(commentsText).toContain('\n    Comment 3: nested reply');
      expect(commentsText).toContain('\n    continued reply line');
      expect(commentsText).toContain('\nComment 4: second root');
      expect(commentsText.indexOf('Comment 1')).toBeLessThan(
        commentsText.indexOf('Comment 2'),
      );
      expect(commentsText.indexOf('Comment 2')).toBeLessThan(
        commentsText.indexOf('Comment 3'),
      );
      expect(commentsText.indexOf('Comment 3')).toBeLessThan(
        commentsText.indexOf('Comment 4'),
      );
      expect(commentsText).not.toContain('alice');
      expect(commentsText).not.toContain('2026-12-16T10:0');
    });

    it('still renders comments with missing parents and survives a parent cycle', () => {
      const comments = [
        {
          ...makeComment(1, 'orphan body'),
          parentRedditId: 'missing-parent',
        },
        { ...makeComment(2, 'cycle A'), parentRedditId: 'reddit-comment-3' },
        { ...makeComment(3, 'cycle B'), parentRedditId: 'reddit-comment-2' },
      ];
      const { state } = buildStoryGatePrompt(
        makeRequest('call_in', [redditItem({ comments })]),
      );
      const commentsText = state.slice(state.indexOf('Comments:'));
      expect(commentsText).toContain('orphan body');
      expect(commentsText).toContain('cycle A');
      expect(commentsText).toContain('cycle B');
      expect(commentsText.split('orphan body')).toHaveLength(2);
      expect(commentsText.split('cycle A')).toHaveLength(2);
      expect(commentsText.split('cycle B')).toHaveLength(2);
    });
  });
});
