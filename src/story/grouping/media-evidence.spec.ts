import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import type {
  LinkSnapshot,
  LinkSnapshotImage,
} from '../../content/types/link-snapshot.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import { GROUPING_CONSTANTS } from './constants';
import {
  galleryOverlap,
  imageHashes,
  imageSetOverlap,
  matchImageEvidence,
} from './media-evidence';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);

function redditPost(
  input: {
    itemId?: string;
    url?: string;
    media?: PostMediaData[];
    linkSnapshot?: LinkSnapshot | null;
  } = {},
): RedditContentItem {
  return {
    kind: 'reddit_post',
    itemId: input.itemId ?? 'post-row-1',
    source: { kind: 'reddit', id: 'sub-1' },
    title: 'Title',
    url: input.url ?? 'https://www.reddit.com/r/test/comments/post1/title/',
    author: 'author',
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: {
      postKind: 'gallery',
      body: 'body',
      comments: [],
      linkSnapshot: input.linkSnapshot ?? null,
      media: input.media ?? [],
    },
  };
}

function rssArticle(itemId = 'article-row-1'): RssContentItem {
  return {
    kind: 'rss_article',
    itemId,
    source: { kind: 'rss', id: 'feed-1' },
    title: 'Article',
    url: 'https://example.com/article',
    author: null,
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: {
      summary: 'summary',
      content: 'content',
      publication: 'Example',
    },
  };
}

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

function snapshotImage(
  overrides: Partial<LinkSnapshotImage> = {},
): LinkSnapshotImage {
  return {
    position: 0,
    storedPath: 'media/images/a.jpg',
    sha256: HASH_A,
    width: 100,
    height: 100,
    caption: null,
    fetchStatus: 'stored',
    ...overrides,
  };
}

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

describe('imageHashes', () => {
  it('returns stored SHA-256 identities ordered by media position', () => {
    const item = redditPost({
      media: [
        mediaRow({ id: 'm2', position: 1, sha256: HASH_B }),
        mediaRow({ id: 'm1', position: 0, sha256: HASH_A }),
      ],
    });
    expect(imageHashes(item)).toEqual([HASH_A, HASH_B]);
  });

  it('normalizes stored SHA-256 strings to trimmed lowercase', () => {
    const item = redditPost({
      media: [mediaRow({ sha256: `  ${HASH_A.toUpperCase()}  ` })],
    });
    expect(imageHashes(item)).toEqual([HASH_A]);
  });

  it('combines post media rows and link-snapshot image refs without duplicates', () => {
    const item = redditPost({
      media: [
        mediaRow({
          mediaKind: 'link_preview',
          position: 0,
          sha256: HASH_A,
        }),
        mediaRow({
          id: 'media-2',
          mediaKind: 'link_preview',
          position: 1,
          sha256: HASH_B,
        }),
      ],
      linkSnapshot: snapshot({
        images: [
          snapshotImage({ position: 0, sha256: HASH_A }),
          snapshotImage({ position: 1, sha256: HASH_B }),
        ],
      }),
    });
    expect(imageHashes(item)).toEqual([HASH_A, HASH_B]);
  });

  it('dedupes repeated image identities in a gallery by first position', () => {
    const item = redditPost({
      media: [
        mediaRow({ id: 'm1', position: 0, sha256: HASH_A }),
        mediaRow({ id: 'm2', position: 1, sha256: HASH_B }),
        mediaRow({ id: 'm3', position: 2, sha256: HASH_A }),
      ],
    });
    expect(imageHashes(item)).toEqual([HASH_A, HASH_B]);
  });

  it('ignores failed and metadata_only rows even when they carry hashes', () => {
    const item = redditPost({
      media: [
        mediaRow({ id: 'stored', position: 0, sha256: HASH_A }),
        mediaRow({
          id: 'failed',
          position: 1,
          sha256: HASH_B,
          fetchStatus: 'failed',
        }),
        mediaRow({
          id: 'metadata',
          position: 2,
          sha256: HASH_C,
          fetchStatus: 'metadata_only',
        }),
        mediaRow({
          id: 'video',
          position: 3,
          mediaKind: 'video',
          sha256: HASH_D,
        }),
      ],
      linkSnapshot: snapshot({
        images: [
          snapshotImage({ position: 0, sha256: HASH_A }),
          snapshotImage({
            position: 1,
            storedPath: 'media/images/b.jpg',
            sha256: HASH_B,
            fetchStatus: 'failed',
          }),
        ],
      }),
    });
    expect(imageHashes(item)).toEqual([HASH_A]);
  });

  it('uses storedPath when a stored row has no SHA-256', () => {
    const item = redditPost({
      media: [
        mediaRow({
          position: 0,
          storedPath: 'media/images/path-only.jpg',
          sha256: null,
        }),
        mediaRow({
          id: 'media-2',
          position: 1,
          sourceUrl: 'https://i.redd.it/url-only.jpg',
          storedPath: null,
          sha256: null,
        }),
      ],
    });
    expect(imageHashes(item)).toEqual(['media/images/path-only.jpg']);
  });

  it('returns no image identities for RSS articles', () => {
    expect(imageHashes(rssArticle())).toEqual([]);
  });
});

describe('imageSetOverlap', () => {
  it('returns one for identical non-empty image sets', () => {
    expect(imageSetOverlap([HASH_A, HASH_B], [HASH_B, HASH_A])).toBe(1);
  });

  it('returns zero for disjoint or empty sets', () => {
    expect(imageSetOverlap([HASH_A], [HASH_B])).toBe(0);
    expect(imageSetOverlap([], [])).toBe(0);
    expect(imageSetOverlap([HASH_A], [])).toBe(0);
  });

  it('computes exact-set Jaccard overlap and ignores duplicates', () => {
    expect(
      imageSetOverlap([HASH_A, HASH_A, HASH_B], [HASH_A, HASH_C]),
    ).toBeCloseTo(1 / 3);
  });
});

describe('galleryOverlap', () => {
  it('returns one for identical ordered galleries', () => {
    expect(
      galleryOverlap([HASH_A, HASH_B, HASH_C], [HASH_A, HASH_B, HASH_C]),
    ).toBe(1);
  });

  it('returns zero for disjoint or empty galleries', () => {
    expect(galleryOverlap([HASH_A], [HASH_B])).toBe(0);
    expect(galleryOverlap([], [HASH_A])).toBe(0);
    expect(galleryOverlap([], [])).toBe(0);
  });

  it('scores a reversed gallery by its longest common subsequence over the longer gallery', () => {
    expect(
      galleryOverlap(
        [HASH_A, HASH_B, HASH_C, HASH_D],
        [HASH_D, HASH_C, HASH_B, HASH_A],
      ),
    ).toBe(1 / 4);
  });

  it('keeps mostly ordered galleries above a single adjacent swap', () => {
    expect(
      galleryOverlap(
        [HASH_A, HASH_B, HASH_C, HASH_D],
        [HASH_B, HASH_A, HASH_C, HASH_D],
      ),
    ).toBe(3 / 4);
  });

  it('scores an order-preserving partial gallery by matched fraction', () => {
    expect(
      galleryOverlap([HASH_A, HASH_B, HASH_C, HASH_D], [HASH_A, HASH_B]),
    ).toBe(2 / 4);
  });
});

function mediaFor(hashes: readonly string[]): PostMediaData[] {
  return hashes.map((sha256, position) =>
    mediaRow({
      id: `media-${position}`,
      position,
      sourceUrl: `https://i.redd.it/${position}.jpg`,
      storedPath: `media/images/${position}.jpg`,
      sha256,
    }),
  );
}

describe('matchImageEvidence', () => {
  it('matches identical single-image SHA-256 hashes with score 1', () => {
    const left = redditPost({ media: mediaFor([HASH_A]) });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_A]),
    });
    expect(matchImageEvidence(left, right)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('does not match different hashes or items without stored images', () => {
    const left = redditPost({ media: mediaFor([HASH_A]) });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_B]),
    });
    expect(matchImageEvidence(left, right)).toBeNull();
    expect(
      matchImageEvidence(left, redditPost({ itemId: 'empty' })),
    ).toBeNull();
  });

  it('matches identical ordered galleries with score 1', () => {
    const gallery = [HASH_A, HASH_B, HASH_C, HASH_D];
    const left = redditPost({ media: mediaFor(gallery) });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor(gallery),
    });
    expect(matchImageEvidence(left, right)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('does not match a partial gallery below the calibrated overlap threshold', () => {
    const left = redditPost({
      media: mediaFor([HASH_A, HASH_B, HASH_C, HASH_D]),
    });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_A, HASH_B]),
    });
    expect(
      galleryOverlap([HASH_A, HASH_B, HASH_C, HASH_D], [HASH_A, HASH_B]),
    ).toBeLessThan(GROUPING_CONSTANTS.image.galleryOverlapThreshold);
    expect(matchImageEvidence(left, right)).toBeNull();
  });

  it('matches a partial gallery above threshold with its overlap ratio as score', () => {
    const left = redditPost({
      media: mediaFor([HASH_A, HASH_B, HASH_C, HASH_D]),
    });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_A, HASH_B, HASH_C]),
    });
    expect(matchImageEvidence(left, right)).toEqual({
      method: 'image',
      score: 3 / 4,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('treats a reversed gallery as order-changed below threshold', () => {
    const left = redditPost({
      media: mediaFor([HASH_A, HASH_B, HASH_C, HASH_D]),
    });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_D, HASH_C, HASH_B, HASH_A]),
    });
    expect(matchImageEvidence(left, right)).toBeNull();
  });

  it('keeps a mostly ordered gallery with an adjacent swap matching at its overlap score', () => {
    const left = redditPost({
      media: mediaFor([HASH_A, HASH_B, HASH_C, HASH_D]),
    });
    const right = redditPost({
      itemId: 'post-row-2',
      media: mediaFor([HASH_B, HASH_A, HASH_C, HASH_D]),
    });
    expect(matchImageEvidence(left, right)).toEqual({
      method: 'image',
      score: 3 / 4,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('ignores failed and metadata-only rows when matching', () => {
    const left = redditPost({ media: mediaFor([HASH_A]) });
    const right = redditPost({
      itemId: 'post-row-2',
      media: [
        mediaRow({
          id: 'failed',
          position: 0,
          sha256: HASH_A,
          fetchStatus: 'failed',
        }),
        mediaRow({
          id: 'metadata',
          position: 1,
          sha256: HASH_A,
          fetchStatus: 'metadata_only',
        }),
        mediaRow({ id: 'stored', position: 2, sha256: HASH_B }),
      ],
    });
    expect(matchImageEvidence(left, right)).toBeNull();
  });

  it('never matches image evidence across Reddit and RSS items', () => {
    const reddit = redditPost({ media: mediaFor([HASH_A]) });
    const rss = rssArticle();
    expect(matchImageEvidence(reddit, rss)).toBeNull();
    const rssWithForcedMedia = {
      ...rss,
      material: {
        ...rss.material,
        media: mediaFor([HASH_A]),
        linkSnapshot: snapshot({
          images: [snapshotImage({ position: 0, sha256: HASH_A })],
        }),
      },
    } as unknown as ContentItem;
    expect(imageHashes(rssWithForcedMedia)).toEqual([]);
    expect(matchImageEvidence(reddit, rssWithForcedMedia)).toBeNull();
  });
});
