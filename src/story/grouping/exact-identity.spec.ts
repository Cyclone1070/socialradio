import type {
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import type { LinkSnapshot } from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import { GROUPING_CONSTANTS } from './constants';
import {
  canonicalIdentityUrls,
  canonicalUrlOrNull,
  explicitLinkReferenceIds,
  extractRedditPostId,
  matchExactIdentity,
  matchLinkEvidence,
  matchRedditTargetEvidence,
  matchUrlEvidence,
  redditTargetPostIds,
  type IdentityItem,
} from './exact-identity';

function snapshot(overrides: Partial<LinkSnapshot> = {}): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: null,
    finalUrl: null,
    title: null,
    siteName: null,
    author: null,
    publishedAt: null,
    text: null,
    truncated: false,
    images: [],
    failureCode: null,
    contentHash: null,
    ...overrides,
  };
}

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function mediaRow(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://i.redd.it/a.jpg',
    storedPath: 'media/images/a.jpg',
    sha256: HASH_A,
    width: 100,
    height: 100,
    fetchStatus: 'stored',
    ...overrides,
  };
}

function redditPost(
  input: {
    itemId?: string;
    url?: string;
    linkUrl?: string | null;
    materialLinkUrl?: string | null;
    crosspostParentId?: string | null;
    linkReferenceIds?: readonly string[];
    linkSnapshot?: LinkSnapshot | null;
    media?: PostMediaData[];
  } = {},
): IdentityItem {
  const item: RedditContentItem = {
    kind: 'reddit_post',
    itemId: input.itemId ?? 'post-row-1',
    source: { kind: 'reddit', id: 'sub-1' },
    title: 'Title',
    url: input.url ?? 'https://www.reddit.com/r/test/comments/postrow1/title/',
    author: 'author',
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: {
      postKind: 'text',
      body: 'body',
      comments: [],
      linkSnapshot: input.linkSnapshot ?? null,
      media: input.media ?? [],
    },
  };
  return {
    ...item,
    ...(input.linkUrl !== undefined ? { linkUrl: input.linkUrl } : {}),
    ...(input.crosspostParentId !== undefined
      ? { crosspostParentId: input.crosspostParentId }
      : {}),
    ...(input.linkReferenceIds !== undefined
      ? { linkReferenceIds: input.linkReferenceIds }
      : {}),
    material: {
      ...item.material,
      ...(input.materialLinkUrl !== undefined
        ? { linkUrl: input.materialLinkUrl }
        : {}),
    },
  };
}

function rssArticle(
  input: { itemId?: string; url?: string } = {},
): RssContentItem {
  return {
    kind: 'rss_article',
    itemId: input.itemId ?? 'article-row-1',
    source: { kind: 'rss', id: 'feed-1' },
    title: 'Article',
    url: input.url ?? 'https://example.com/article',
    author: null,
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: {
      summary: 'summary',
      content: 'content',
      publication: 'Example',
    },
  };
}

describe('URL normalization helpers', () => {
  it('canonicalizes URLs through the content canonicalizer', () => {
    expect(
      canonicalUrlOrNull(
        ' HTTPS://Example.com/story/?utm_source=reddit&id=7#frag ',
      ),
    ).toBe('https://example.com/story?id=7');
  });

  it('returns null for invalid, empty and non-http URLs without throwing', () => {
    expect(canonicalUrlOrNull('not a url')).toBeNull();
    expect(canonicalUrlOrNull('ftp://example.com/file')).toBeNull();
    expect(canonicalUrlOrNull('mailto:a@example.com')).toBeNull();
    expect(canonicalUrlOrNull('')).toBeNull();
    expect(canonicalUrlOrNull('   ')).toBeNull();
    expect(canonicalUrlOrNull(null)).toBeNull();
    expect(canonicalUrlOrNull(undefined)).toBeNull();
  });

  it('collects and dedupes canonical identity URLs for a Reddit item', () => {
    const item = redditPost({
      url: 'https://www.reddit.com/r/test/comments/abc123/title/?utm_source=share',
      linkUrl: 'https://Example.com/story/?utm_campaign=x#top',
      materialLinkUrl: 'https://other.example/page/',
      linkSnapshot: snapshot({
        canonicalUrl: 'https://example.com/story/?utm_source=other',
        finalUrl: 'https://final.example/path/?utm_medium=y',
      }),
    });
    expect(canonicalIdentityUrls(item)).toEqual([
      'https://www.reddit.com/r/test/comments/abc123/title',
      'https://example.com/story',
      'https://other.example/page',
      'https://final.example/path',
    ]);
  });

  it('collects canonical URLs for RSS items and ignores invalid fields', () => {
    expect(
      canonicalIdentityUrls(
        rssArticle({ url: 'https://Example.com/article/?utm_source=x' }),
      ),
    ).toEqual(['https://example.com/article']);
    expect(
      canonicalIdentityUrls(
        redditPost({ url: 'not a url', linkUrl: 'ftp://x' }),
      ),
    ).toEqual([]);
  });

  it('still uses snapshot URLs when a failed snapshot recorded a target', () => {
    const item = redditPost({
      linkSnapshot: snapshot({
        status: 'failed',
        canonicalUrl: 'https://example.com/story/',
        failureCode: 'network_error',
      }),
    });
    expect(canonicalIdentityUrls(item)).toContain('https://example.com/story');
  });
});

describe('extractRedditPostId', () => {
  it('extracts lowercase Reddit post ids from standard and comment URLs', () => {
    expect(
      extractRedditPostId(
        'https://www.reddit.com/r/news/comments/AbC123/some_title/?utm_source=share',
      ),
    ).toBe('abc123');
    expect(
      extractRedditPostId('https://old.reddit.com/r/news/comments/abc123'),
    ).toBe('abc123');
    expect(
      extractRedditPostId('https://reddit.com/comments/abc123/title/'),
    ).toBe('abc123');
    expect(
      extractRedditPostId('https://np.reddit.com/r/news/comments/abc123/'),
    ).toBe('abc123');
    expect(
      extractRedditPostId(
        'https://www.reddit.com/r/news/comments/abc123/comment/xyz/',
      ),
    ).toBe('abc123');
  });

  it('extracts a Reddit post id from a redd.it short link', () => {
    expect(extractRedditPostId('https://redd.it/abc123?utm_source=share')).toBe(
      'abc123',
    );
  });

  it('returns null when no Reddit post id is extractable', () => {
    expect(extractRedditPostId('https://www.reddit.com/r/news/')).toBeNull();
    expect(
      extractRedditPostId('https://www.reddit.com/r/news/s/AbCdEf'),
    ).toBeNull();
    expect(
      extractRedditPostId('https://example.com/r/news/comments/abc123/'),
    ).toBeNull();
    expect(extractRedditPostId('https://redd.it/')).toBeNull();
    expect(
      extractRedditPostId('ftp://www.reddit.com/r/news/comments/abc123/'),
    ).toBeNull();
    expect(extractRedditPostId('not a url')).toBeNull();
    expect(extractRedditPostId('')).toBeNull();
    expect(extractRedditPostId(null)).toBeNull();
  });
});

describe('Reddit target and explicit reference ids', () => {
  it('collects own and linked Reddit post ids from all URL fields', () => {
    const item = redditPost({
      url: 'https://www.reddit.com/r/a/comments/OWN123/title/',
      linkUrl: 'https://old.reddit.com/r/b/comments/Target456/x/?utm_source=x',
      linkSnapshot: snapshot({
        canonicalUrl: 'https://www.reddit.com/r/c/comments/OTHER789/',
        finalUrl: 'https://example.com/final',
      }),
      crosspostParentId: 't3_Own123',
      linkReferenceIds: [' t3_REL999 ', 'rel999', '  ', 'bad id!'],
    });
    expect(redditTargetPostIds(item)).toEqual([
      'own123',
      'target456',
      'other789',
      'rel999',
    ]);
    expect(explicitLinkReferenceIds(item)).toEqual(['own123', 'rel999']);
  });

  it('does not produce Reddit target ids for RSS items', () => {
    expect(redditTargetPostIds(rssArticle())).toEqual([]);
    expect(explicitLinkReferenceIds(rssArticle())).toEqual([]);
  });

  it('ignores invalid explicit reference ids and dedupes valid ones', () => {
    const item = redditPost({
      url: 'https://example.com/no-reddit-id',
      crosspostParentId: '  ',
      linkReferenceIds: ['ABC123', 't3_abc123', 'bad/id', ''],
    });
    expect(explicitLinkReferenceIds(item)).toEqual(['abc123']);
    expect(redditTargetPostIds(item)).toEqual(['abc123']);
  });
});

const EXACT_EVIDENCE = {
  method: 'exact',
  score: 1,
  sameStory: true,
  methodVersion: GROUPING_CONSTANTS.version,
} as const;

describe('link identity evidence', () => {
  it('matches RSS articles by canonicalized URL', () => {
    const left = rssArticle({
      itemId: 'one',
      url: 'https://Example.com/article/?utm_source=feed&id=4#top',
    });
    const right = rssArticle({
      itemId: 'two',
      url: 'https://example.com/article/?id=4',
    });
    expect(matchUrlEvidence(left, right)).toEqual(EXACT_EVIDENCE);
    expect(matchLinkEvidence(left, right)).toEqual(EXACT_EVIDENCE);
  });

  it('does not match different or invalid RSS URLs', () => {
    expect(
      matchUrlEvidence(
        rssArticle({ url: 'https://example.com/one' }),
        rssArticle({ itemId: 'two', url: 'https://example.com/two' }),
      ),
    ).toBeNull();
    expect(
      matchLinkEvidence(
        rssArticle({ url: 'not a url' }),
        rssArticle({ itemId: 'two', url: 'not a url' }),
      ),
    ).toBeNull();
  });

  it('matches two Reddit posts sharing a canonical external link target', () => {
    const left = redditPost({
      itemId: 'post-a',
      url: 'https://www.reddit.com/r/a/comments/aaaaaa/story/',
      linkUrl: 'https://Example.com/story/?utm_source=reddit#frag',
    });
    const right = redditPost({
      itemId: 'post-b',
      url: 'https://www.reddit.com/r/b/comments/bbbbbb/story/',
      linkSnapshot: snapshot({
        canonicalUrl: 'https://example.com/story',
      }),
    });
    expect(matchUrlEvidence(left, right)).toEqual(EXACT_EVIDENCE);
    expect(matchLinkEvidence(left, right)).toEqual(EXACT_EVIDENCE);
  });

  it('matches a Reddit crosspost target thread by its extracted post id', () => {
    const target = redditPost({
      itemId: 'post-target',
      url: 'https://www.reddit.com/r/news/comments/Target1/title/',
    });
    const crosspostByUrl = redditPost({
      itemId: 'post-cross-1',
      url: 'https://www.reddit.com/r/other/comments/Cross1/title/',
      linkSnapshot: snapshot({
        canonicalUrl:
          'https://old.reddit.com/r/news/comments/target1/title/?utm_source=x',
      }),
    });
    const crosspostByReference = redditPost({
      itemId: 'post-cross-2',
      url: 'https://www.reddit.com/r/third/comments/Cross2/title/',
      crosspostParentId: 't3_TARGET1',
    });
    expect(matchRedditTargetEvidence(target, crosspostByUrl)).toEqual(
      EXACT_EVIDENCE,
    );
    expect(matchLinkEvidence(target, crosspostByUrl)).toEqual(EXACT_EVIDENCE);
    expect(matchRedditTargetEvidence(target, crosspostByReference)).toEqual(
      EXACT_EVIDENCE,
    );
    expect(matchLinkEvidence(target, crosspostByReference)).toEqual(
      EXACT_EVIDENCE,
    );
  });

  it('does not match unrelated Reddit posts', () => {
    const left = redditPost({
      itemId: 'post-a',
      url: 'https://www.reddit.com/r/news/comments/aaaaaa/one/',
      linkUrl: 'https://example.com/one',
    });
    const right = redditPost({
      itemId: 'post-b',
      url: 'https://www.reddit.com/r/news/comments/bbbbbb/two/',
      linkUrl: 'https://example.com/two',
    });
    expect(matchUrlEvidence(left, right)).toBeNull();
    expect(matchRedditTargetEvidence(left, right)).toBeNull();
    expect(matchLinkEvidence(left, right)).toBeNull();
  });

  it('never compares link identity across Reddit and RSS', () => {
    const reddit = redditPost({
      linkUrl: 'https://example.com/shared',
    });
    const rss = rssArticle({ url: 'https://example.com/shared' });
    expect(matchUrlEvidence(reddit, rss)).toBeNull();
    expect(matchRedditTargetEvidence(reddit, rss)).toBeNull();
    expect(matchLinkEvidence(reddit, rss)).toBeNull();
  });
});

describe('matchExactIdentity', () => {
  it('returns exact evidence when canonical URLs match', () => {
    const left = rssArticle({ url: 'https://example.com/story/?utm_source=a' });
    const right = rssArticle({
      itemId: 'two',
      url: 'https://example.com/story',
    });
    expect(matchExactIdentity(left, right)).toEqual(EXACT_EVIDENCE);
  });

  it('returns method image evidence for identical exact image hashes', () => {
    const left = redditPost({
      itemId: 'image-a',
      url: 'https://www.reddit.com/r/pics/comments/imagea/one/',
      media: [mediaRow({ sha256: HASH_A })],
    });
    const right = redditPost({
      itemId: 'image-b',
      url: 'https://www.reddit.com/r/pics/comments/imageb/two/',
      media: [mediaRow({ sha256: HASH_A })],
    });
    expect(matchExactIdentity(left, right)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('returns image evidence for identical ordered galleries and null for reordered ones', () => {
    const gallery = [
      mediaRow({ id: 'm0', position: 0, sha256: HASH_A }),
      mediaRow({ id: 'm1', position: 1, sha256: HASH_B }),
    ];
    const left = redditPost({
      itemId: 'gallery-a',
      url: 'https://www.reddit.com/r/pics/comments/gallerya/one/',
      media: gallery,
    });
    const same = redditPost({
      itemId: 'gallery-b',
      url: 'https://www.reddit.com/r/pics/comments/galleryb/two/',
      media: [
        mediaRow({ id: 'n0', position: 0, sha256: HASH_A }),
        mediaRow({ id: 'n1', position: 1, sha256: HASH_B }),
      ],
    });
    const reversed = redditPost({
      itemId: 'gallery-c',
      url: 'https://www.reddit.com/r/pics/comments/galleryc/three/',
      media: [
        mediaRow({ id: 'p0', position: 0, sha256: HASH_B }),
        mediaRow({ id: 'p1', position: 1, sha256: HASH_A }),
      ],
    });
    expect(matchExactIdentity(left, same)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
    expect(matchExactIdentity(left, reversed)).toBeNull();
  });

  it('returns null when neither link identity nor image evidence matches', () => {
    const left = redditPost({
      itemId: 'image-a',
      url: 'https://www.reddit.com/r/pics/comments/imagea/one/',
      media: [mediaRow({ sha256: HASH_A })],
    });
    const right = redditPost({
      itemId: 'image-b',
      url: 'https://www.reddit.com/r/pics/comments/imageb/two/',
      media: [mediaRow({ sha256: HASH_B })],
    });
    expect(matchExactIdentity(left, right)).toBeNull();
  });

  it('prefers exact link evidence when both link and image evidence match', () => {
    const left = redditPost({
      itemId: 'post-a',
      url: 'https://www.reddit.com/r/pics/comments/postaa/one/',
      linkUrl: 'https://example.com/shared',
      media: [mediaRow({ sha256: HASH_A })],
    });
    const right = redditPost({
      itemId: 'post-b',
      url: 'https://www.reddit.com/r/pics/comments/postbb/two/',
      linkUrl: 'https://example.com/shared/?utm_source=x',
      media: [mediaRow({ sha256: HASH_A })],
    });
    expect(matchExactIdentity(left, right)).toEqual(EXACT_EVIDENCE);
  });

  it('never returns identity evidence across Reddit and RSS', () => {
    const reddit = redditPost({ media: [mediaRow({ sha256: HASH_A })] });
    const rss = rssArticle({ url: reddit.url });
    expect(matchExactIdentity(reddit, rss)).toBeNull();
  });

  it('accepts plain ContentItem values with no optional reference fields', () => {
    const plain: RedditContentItem = {
      kind: 'reddit_post',
      itemId: 'plain-post',
      source: { kind: 'reddit', id: 'sub-1' },
      title: 'Plain',
      url: 'https://www.reddit.com/r/test/comments/plain1/title/',
      author: null,
      publishedAt: new Date('2026-12-17T12:00:00Z'),
      material: {
        postKind: 'text',
        body: 'body',
        comments: [],
        linkSnapshot: null,
        media: [],
      },
    };
    expect(matchExactIdentity(plain, plain)).toEqual(EXACT_EVIDENCE);
  });
});
