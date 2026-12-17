import type {
  RedditCommentItem,
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import { GROUPING_CONSTANTS } from './constants';
import {
  itemText,
  normalizeText,
  textHash,
  tokenize,
  wordShingles,
} from './text';

const longBody =
  'Body sentence with detail. '.repeat(20) + 'body marker near the end';

const redditComments: RedditCommentItem[] = [
  {
    id: 'comment-1',
    redditId: 'rd-comment-1',
    author: 'first_commenter',
    body: 'First comment body with enough detail to matter.',
    score: 12,
    publishedAt: new Date('2026-01-02T04:00:00.000Z'),
    parentRedditId: null,
    isOp: false,
  },
  {
    id: 'comment-2',
    redditId: 'rd-comment-2',
    author: 'second_commenter',
    body: 'Second comment body that also belongs in the material.',
    score: 4,
    publishedAt: new Date('2026-01-02T05:00:00.000Z'),
    parentRedditId: 'rd-comment-1',
    isOp: false,
  },
];

function makeRedditItem(
  overrides: Partial<RedditContentItem['material']> = {},
): RedditContentItem {
  return {
    kind: 'reddit_post',
    itemId: 'reddit-item-1',
    source: { kind: 'reddit', id: 'source-reddit' },
    title: 'The complete Reddit post title',
    url: 'https://www.reddit.com/r/example/comments/abc123/a_post/',
    author: 'original_poster',
    publishedAt: new Date('2026-01-02T03:04:05.000Z'),
    material: {
      postKind: 'link',
      body: longBody,
      comments: redditComments,
      linkSnapshot: {
        status: 'ok',
        canonicalUrl: 'https://example.com/news/story',
        finalUrl: 'https://example.com/news/story',
        title: 'Snapshot title',
        siteName: 'Example News',
        author: 'Reporter Name',
        publishedAt: '2026-01-02T00:00:00.000Z',
        text: 'Full link snapshot article text included in grouping material.',
        truncated: false,
        images: [],
        failureCode: null,
        contentHash: 'snapshot-hash',
      },
      media: [],
      ...overrides,
    },
  };
}

function makeRssItem(
  overrides: Partial<RssContentItem['material']> = {},
): RssContentItem {
  return {
    kind: 'rss_article',
    itemId: 'rss-item-1',
    source: { kind: 'rss', id: 'source-rss' },
    title: 'The complete RSS article title',
    url: 'https://example.com/feed/story',
    author: 'Feed Author',
    publishedAt: new Date('2026-01-03T00:00:00.000Z'),
    material: {
      summary: 'RSS article summary that must be included.',
      content: 'Full RSS article content that must be included in grouping.',
      publication: 'Example Publication',
      ...overrides,
    },
  };
}

describe('itemText', () => {
  it('includes the full Reddit title, body, comments with authors, and snapshot text', () => {
    const item = makeRedditItem();
    const text = itemText(item);
    expect(text).toContain(item.title);
    expect(text).toContain(longBody);
    expect(text).toContain('first_commenter');
    expect(text).toContain(redditComments[0].body);
    expect(text).toContain('second_commenter');
    expect(text).toContain(redditComments[1].body);
    expect(text).toContain(
      'Full link snapshot article text included in grouping material.',
    );
  });

  it('keeps Reddit body and comment text beyond the first 300 characters', () => {
    const bodyTail = 'body-detail-after-three-hundred-characters';
    const commentTail = 'comment-detail-after-three-hundred-characters';
    const item = makeRedditItem({
      body: 'x'.repeat(400) + ' ' + bodyTail,
      comments: [
        { ...redditComments[0], body: 'y'.repeat(400) + ' ' + commentTail },
      ],
    });
    const text = itemText(item);
    expect(text).toContain(bodyTail);
    expect(text).toContain(commentTail);
  });

  it('includes the RSS title, summary, content, and publication', () => {
    const item = makeRssItem();
    const text = itemText(item);
    expect(text).toContain(item.title);
    expect(text).toContain(item.material.summary);
    expect(text).toContain(item.material.content ?? 'missing RSS content');
    expect(text).toContain(item.material.publication);
  });

  it('omits absent material without emitting placeholder words', () => {
    const reddit = itemText(makeRedditItem({ linkSnapshot: null }));
    expect(reddit).toContain(longBody);
    expect(reddit).not.toContain('null');
    expect(reddit).not.toContain('undefined');

    const rss = itemText(makeRssItem({ content: null }));
    expect(rss).toContain('RSS article summary');
    expect(rss).not.toContain('null');
    expect(rss).not.toContain('undefined');
  });

  it('distinguishes comments by their author', () => {
    const changed = makeRedditItem({
      comments: [
        { ...redditComments[0], author: 'different_commenter' },
        redditComments[1],
      ],
    });
    expect(itemText(changed)).not.toBe(itemText(makeRedditItem()));
  });
});

describe('normalizeText', () => {
  it('lowercases, applies NFKC, and normalizes punctuation and whitespace', () => {
    expect(normalizeText('  Ｈｅｌｌｏ,\tWORLD!!  ﬁne—affair\n')).toBe(
      'hello world fine affair',
    );
  });

  it('returns an empty string when there is no text content', () => {
    expect(normalizeText('')).toBe('');
    expect(normalizeText(' \t\n ')).toBe('');
    expect(normalizeText('—…!!')).toBe('');
  });

  it('is idempotent', () => {
    const once = normalizeText('Hello,   WORLD!! ﬁne');
    expect(normalizeText(once)).toBe(once);
  });
});

describe('textHash', () => {
  it('hashes the normalized full text with SHA-256', () => {
    expect(textHash('Hello, WORLD!')).toBe(
      'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9',
    );
    expect(textHash('  hello\t world...')).toBe(textHash('Hello, WORLD!'));
  });

  it('hashes past the first 300 characters', () => {
    const prefix = 'same opening words '.repeat(30);
    const first = prefix + 'ending alpha';
    const second = prefix + 'ending beta';
    expect(prefix.length).toBeGreaterThan(300);
    expect(textHash(first)).not.toBe(textHash(second));
    expect(textHash('')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('tokenize', () => {
  it('splits normalized text into word tokens', () => {
    expect(tokenize("Hello, world! It's fine.")).toEqual([
      'hello',
      'world',
      'it',
      's',
      'fine',
    ]);
  });

  it('returns an empty list for text with no words', () => {
    expect(tokenize(' ... ')).toEqual([]);
    expect(tokenize('')).toEqual([]);
  });
});

describe('wordShingles', () => {
  it('builds consecutive shingles with the configured default size', () => {
    expect(wordShingles('one two three four five six seven')).toEqual(
      new Set([
        'one two three four five',
        'two three four five six',
        'three four five six seven',
      ]),
    );
  });

  it('uses the requested size and normalizes the text first', () => {
    expect(wordShingles('One, two; THREE four', 2)).toEqual(
      new Set(['one two', 'two three', 'three four']),
    );
  });

  it('returns an empty set for empty text, short text, or whitespace', () => {
    expect(wordShingles('')).toEqual(new Set<string>());
    expect(wordShingles('   ')).toEqual(new Set<string>());
    expect(wordShingles('too short')).toEqual(new Set<string>());
    expect(
      wordShingles('one two three four', GROUPING_CONSTANTS.text.shingleSize),
    ).toEqual(new Set<string>());
  });

  it('rejects a non-positive or non-integer shingle size', () => {
    expect(() => wordShingles('one two', 0)).toThrow(RangeError);
    expect(() => wordShingles('one two', 1.5)).toThrow(RangeError);
  });
});
