import type { LinkSnapshot } from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import {
  STORY_GATE_BAD_REASON_CODES,
  STORY_GATE_GOOD_REASON_CODES,
  STORY_GATE_PASS_SCORE,
  STORY_GATE_REASON_CODES,
  storyGateDecisionSchema,
} from '../story-gate.schema';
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
      expect(STORY_GATE_PROMPT_VERSION).toBe('story-gate-v3');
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
    it('counts titles, bodies, all comments and link-snapshot text only', () => {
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
        'Story title'.length +
          'Item title'.length +
          'post body'.length +
          'comment one'.length +
          'comment two is longer'.length +
          'snapshot text'.length,
      );
    });

    it('counts RSS summary, content and link-snapshot text without nulls', () => {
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
        'Story title'.length +
          'Article title'.length +
          'summary prose'.length +
          'content prose'.length +
          'snapshot prose'.length,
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
        const remainder = minimum - storyTitle.length - itemTitle.length;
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

    it('counts all comments and link-snapshot text toward the call-in minimum', () => {
      const storyTitle = 'S'.repeat(STORY_GATE_MIN_TITLE_CHARS);
      const itemTitle = 'I'.repeat(10);
      const item = redditItem({
        title: itemTitle,
        body: 'b'.repeat(60),
        comments: [
          makeComment(
            1,
            'c'.repeat(
              STORY_GATE_MIN_MATERIAL_CHARS.call_in -
                storyTitle.length -
                itemTitle.length -
                60 -
                40,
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
  });

  describe('buildStoryGatePrompt', () => {
    it('lists only stored raster paths, including link-snapshot images, once', () => {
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

      expect(prompt.imagePaths).toEqual([
        'reddit/images/photo.jpg',
        'reddit/images/preview.webp',
        'reddit/images/linked.png',
      ]);
      expect(prompt.userPrompt).toContain('reddit/images/photo.jpg');
      expect(prompt.userPrompt).toContain('reddit/images/linked.png');
    });

    it('builds distinct call-in and news gate prose without restating the response schema', () => {
      const news = buildStoryGatePrompt(
        makeRequest('news_roundup', [rssItem()]),
      );
      const callIn = buildStoryGatePrompt(makeRequest('call_in', []));
      const { systemPrompt, responseSchema } = news;

      expect(systemPrompt).toContain('news-roundup story gate');
      expect(callIn.systemPrompt).toContain('call-in story gate');
      expect(systemPrompt).not.toBe(callIn.systemPrompt);
      for (const phrase of [
        'recent',
        'consequential',
        'named, credit-worthy publication',
        'duplicate',
        'rumour',
        'unclear sourcing',
      ]) {
        expect(systemPrompt).toContain(phrase);
      }
      for (const phrase of [
        'real stake',
        'genuine dilemma',
        'vivid human detail',
        'outrage bait',
        'one-line joke',
      ]) {
        expect(callIn.systemPrompt).toContain(phrase);
      }
      for (const prompt of [systemPrompt, callIn.systemPrompt]) {
        for (const code of STORY_GATE_REASON_CODES.filter((code) =>
          code.includes('_'),
        )) {
          expect(prompt).not.toContain(code);
        }
        for (const code of STORY_GATE_REASON_CODES) {
          expect(prompt).not.toContain('`' + code + '`');
          expect(prompt).not.toContain('"' + code + '"');
        }
        expect(prompt).not.toMatch(
          /\b(verdict|score|reasonCodes|reason|reporterSuitable)\b/,
        );
        expect(prompt).not.toContain(String(STORY_GATE_PASS_SCORE));
        expect(prompt).not.toContain('JSON');
        expect(prompt).not.toContain('{');
        expect(prompt).not.toMatch(/reporter/i);
      }

      expect(responseSchema).toBe(storyGateDecisionSchema);
      const valid = {
        verdict: 'good',
        score: STORY_GATE_PASS_SCORE,
        reasonCodes: [STORY_GATE_GOOD_REASON_CODES[0]],
        reason: 'Clear and substantive.',
      };
      expect(responseSchema.safeParse(valid).success).toBe(true);
      for (const code of STORY_GATE_GOOD_REASON_CODES) {
        expect(
          responseSchema.safeParse({ ...valid, reasonCodes: [code] }).success,
        ).toBe(true);
      }
      const bad = {
        ...valid,
        verdict: 'bad',
        score: 59,
        reasonCodes: [STORY_GATE_BAD_REASON_CODES[0]],
      };
      for (const code of STORY_GATE_BAD_REASON_CODES) {
        expect(
          responseSchema.safeParse({ ...bad, reasonCodes: [code] }).success,
        ).toBe(true);
      }
      expect(
        responseSchema.safeParse({
          ...valid,
          reasonCodes: ['unknown_or_changed_code'],
        }).success,
      ).toBe(false);
      expect(
        responseSchema.safeParse({ ...valid, score: 59, verdict: 'good' })
          .success,
      ).toBe(false);
      expect(
        responseSchema.safeParse({ ...valid, score: 60, verdict: 'bad' })
          .success,
      ).toBe(false);
      expect(responseSchema.safeParse(bad).success).toBe(true);
      expect(
        responseSchema.safeParse({ ...valid, reporterSuitable: false }).success,
      ).toBe(false);
    });

    it('includes kind, titles, sources, publication times and complete Reddit material', () => {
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

      const { userPrompt } = buildStoryGatePrompt(request);

      expect(userPrompt).toContain('call_in');
      expect(userPrompt).toContain(LONG_TITLE);
      expect(userPrompt).toContain('Unique Reddit item title');
      expect(userPrompt).toContain('r/uniqueposts');
      expect(userPrompt).toContain('2026-12-16T09:00:00.000Z');
      expect(userPrompt).toContain(longBody);
      for (const comment of comments) {
        expect(userPrompt).toContain(comment.author ?? '');
        expect(userPrompt).toContain(comment.body);
      }
      expect(userPrompt).toContain(snapshotText);
      expect(userPrompt).toContain('https://example.com/snapshot-link');
      expect(userPrompt).toContain('media/snapshot-image.png');
      expect(userPrompt).toContain('c'.repeat(64));
      expect(userPrompt).toContain('media/call-in-photo.jpg');
      expect(userPrompt).toContain('b'.repeat(64));
      expect(userPrompt).toContain('1600');
      expect(userPrompt).toContain('900');
      expect(userPrompt).toContain(
        'https://www.reddit.com/r/programming/comments/abc/post/',
      );
    });

    it('includes complete RSS summary, content and publication', () => {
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

      const { userPrompt } = buildStoryGatePrompt(request);

      expect(userPrompt).toContain('news_roundup');
      expect(userPrompt).toContain(LONG_TITLE);
      expect(userPrompt).toContain('Unique news article title');
      expect(userPrompt).toContain('Unique News Feed');
      expect(userPrompt).toContain('2026-12-16T08:00:00.000Z');
      expect(userPrompt).toContain('Wed, 16 Dec 2026 08:00:00 +0000');
      expect(userPrompt).toContain(summary);
      expect(userPrompt).toContain(content);
      expect(userPrompt).toContain(snapshotText);
      expect(userPrompt).toContain('media/news-photo.jpg');
      expect(userPrompt).not.toContain('Field-reporter question');
      expect(userPrompt).not.toContain('reporterSuitable');
      expect(userPrompt).not.toContain('strong scene, detail or quote');
    });

    it('includes every included item and no other story or digest content', () => {
      const request = makeRequest('news_roundup', [
        rssItem({ itemId: 'a', title: 'First included article' }),
        rssItem({ itemId: 'b', title: 'Second included article' }),
      ]);

      const { userPrompt } = buildStoryGatePrompt(request);

      expect(userPrompt).toContain('First included article');
      expect(userPrompt).toContain('Second included article');
      expect(userPrompt).not.toContain('rejected story');
      expect(userPrompt).not.toContain('model digest');
    });
  });
});
