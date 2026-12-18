import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ContentItem,
  RedditContentItem,
} from '../../content/types/content-item.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import { computePerceptualHash } from '../../content/perceptual-hash';
import { GROUPING_CONSTANTS } from './constants';
import { matchExactIdentity } from './exact-identity';
import {
  imagePerceptualHashes,
  matchPerceptualImageEvidence,
} from './perceptual-evidence';

const ALGORITHM = 'dhash64-v1';
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

function fixture(name: string): Buffer {
  return readFileSync(
    join(__dirname, '../../content/__fixtures__/perceptual-hash', name),
  );
}

function fingerprint(name: string): string {
  const hash = computePerceptualHash(fixture(name));
  if (hash === null) throw new Error(`fixture ${name} did not fingerprint`);
  return hash;
}

const LANDSCAPE = fingerprint('landscape.png');
const RECOMPRESSED = fingerprint('landscape-recompressed.jpg');
const RESIZED = fingerprint('landscape-resized.jpg');
const CROPPED = fingerprint('landscape-cropped.jpg');
const UNRELATED = fingerprint('unrelated.png');
const ZERO = `${ALGORITHM}:0000000000000000`;
const BITS_10 = `${ALGORITHM}:00000000000003ff`;
const BITS_11 = `${ALGORITHM}:00000000000007ff`;

function mediaRow(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://i.redd.it/a.jpg',
    storedPath: 'media/images/a.jpg',
    sha256: SHA_A,
    width: 100,
    height: 100,
    fetchStatus: 'stored',
    perceptualHash: null,
    ...overrides,
  };
}

function redditPost(
  media: PostMediaData[],
  itemId = 'post-row-1',
): RedditContentItem {
  return {
    kind: 'reddit_post',
    itemId,
    source: { kind: 'reddit', id: 'sub-1' },
    title: 'Title',
    url: `https://www.reddit.com/r/test/comments/${itemId}/title/`,
    author: 'author',
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: {
      postKind: 'image',
      body: 'body',
      comments: [],
      linkSnapshot: null,
      media,
    },
  };
}

function itemWith(
  hash: string | null | undefined,
  sha: string,
): RedditContentItem {
  return redditPost([mediaRow({ sha256: sha, perceptualHash: hash ?? null })]);
}

function perceptualMatch(
  left: string | null | undefined,
  right: string | null | undefined,
) {
  return matchPerceptualImageEvidence(
    itemWith(left, SHA_A),
    redditPost(
      [mediaRow({ sha256: SHA_B, perceptualHash: right })],
      'post-row-2',
    ),
  );
}

function galleryItem(
  hashes: readonly (string | null)[],
  shaPrefix: string,
): RedditContentItem {
  return redditPost(
    hashes.map((hash, position) =>
      mediaRow({
        id: `media-${position}`,
        position,
        storedPath: `media/images/${position}.jpg`,
        sourceUrl: `https://i.redd.it/${position}.jpg`,
        sha256: `${shaPrefix}${String(position).repeat(64 - shaPrefix.length)}`,
        perceptualHash: hash,
      }),
    ),
    `gallery-${shaPrefix}`,
  );
}

describe('imagePerceptualHashes', () => {
  it('keeps stored fingerprints in media position order with missing entries as null', () => {
    const item = redditPost([
      mediaRow({
        id: 'late',
        position: 2,
        perceptualHash: RECOMPRESSED,
        sha256: SHA_B,
      }),
      mediaRow({ id: 'first', position: 0, perceptualHash: LANDSCAPE }),
      mediaRow({
        id: 'missing',
        position: 1,
        perceptualHash: null,
        sha256: 'c'.repeat(64),
      }),
    ]);

    expect(imagePerceptualHashes(item)).toEqual([
      LANDSCAPE,
      null,
      RECOMPRESSED,
    ]);
  });

  it('ignores failed, metadata-only and video rows and dedupes mirrored identities', () => {
    const item = redditPost([
      mediaRow({
        id: 'failed',
        position: 0,
        fetchStatus: 'failed',
        perceptualHash: CROPPED,
      }),
      mediaRow({
        id: 'metadata',
        position: 1,
        fetchStatus: 'metadata_only',
        perceptualHash: UNRELATED,
        sha256: 'c'.repeat(64),
      }),
      mediaRow({
        id: 'video',
        position: 2,
        mediaKind: 'video',
        perceptualHash: BITS_10,
      }),
      mediaRow({ id: 'stored', position: 3, perceptualHash: LANDSCAPE }),
      mediaRow({ id: 'mirror', position: 4, perceptualHash: RECOMPRESSED }),
    ]);

    expect(imagePerceptualHashes(item)).toEqual([LANDSCAPE]);
  });

  it('normalizes invalid or missing fingerprints to null and returns empty for RSS', () => {
    const item = redditPost([
      mediaRow({
        id: 'short',
        position: 0,
        perceptualHash: `${ALGORITHM}:abc`,
      }),
      mediaRow({
        id: 'other',
        position: 1,
        perceptualHash: 'other-algo:0000000000000000',
        sha256: 'c'.repeat(64),
      }),
    ]);
    expect(imagePerceptualHashes(item)).toEqual([null, null]);
    const rss: ContentItem = {
      kind: 'rss_article',
      itemId: 'article-1',
      source: { kind: 'rss', id: 'feed-1' },
      title: 'Article',
      url: 'https://example.com/article',
      author: null,
      publishedAt: new Date('2026-12-17T12:00:00Z'),
      material: { summary: 's', content: 'c', publication: 'p' },
    };
    expect(imagePerceptualHashes(rss)).toEqual([]);
  });
});

describe('matchPerceptualImageEvidence', () => {
  it('matches identical decoded image fingerprints with score 1', () => {
    expect(LANDSCAPE).toBe(`${ALGORITHM}:707373ba98f17124`);
    expect(perceptualMatch(LANDSCAPE, LANDSCAPE)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });

  it('matches recompressed, resized and mildly cropped real copies within the calibrated cutoff', () => {
    const expected: [string, string, number][] = [
      ['landscape-recompressed.jpg', RECOMPRESSED, 1],
      ['landscape-resized.jpg', RESIZED, 0.921875],
      ['landscape-cropped.jpg', CROPPED, 0.90625],
    ];
    for (const [name, hash, score] of expected) {
      expect(hash).toBe(fingerprint(name));
      expect(perceptualMatch(LANDSCAPE, hash)).toEqual({
        method: 'image',
        score,
        sameStory: true,
        methodVersion: GROUPING_CONSTANTS.version,
      });
    }
  });

  it('does not match an unrelated real image above the cutoff', () => {
    expect(perceptualMatch(LANDSCAPE, UNRELATED)).toBeNull();
  });

  it('applies the Hamming cutoff inclusively at 10 bits and rejects 11 bits', () => {
    expect(perceptualMatch(ZERO, BITS_10)).toEqual({
      method: 'image',
      score: 1 - 10 / 64,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
    expect(perceptualMatch(ZERO, BITS_11)).toBeNull();
  });

  it('never matches missing, short, malformed or other-algorithm fingerprints', () => {
    const invalid = [
      null,
      undefined,
      '',
      `${ALGORITHM}:`,
      `${ALGORITHM}:abc`,
      `${ALGORITHM}:00000000000003fff`,
      `${ALGORITHM}:gggggggggggggggg`,
      'other-algo:0000000000000000',
    ];
    for (const value of invalid) {
      expect(perceptualMatch(LANDSCAPE, value)).toBeNull();
      expect(perceptualMatch(value, LANDSCAPE)).toBeNull();
    }
    expect(
      matchPerceptualImageEvidence(redditPost([]), redditPost([])),
    ).toBeNull();
  });

  it('matches partial ordered galleries at the overlap threshold and rejects below it', () => {
    const gallery = [
      `${ALGORITHM}:0000000000000001`,
      `${ALGORITHM}:0000000000000002`,
      `${ALGORITHM}:0000000000000003`,
      `${ALGORITHM}:0000000000000004`,
      `${ALGORITHM}:0000000000000005`,
    ];
    const atThreshold = galleryItem(gallery.slice(0, 3), 'c');
    const belowThreshold = galleryItem(gallery.slice(0, 2), 'd');
    const left = galleryItem(gallery, 'e');

    expect(matchPerceptualImageEvidence(left, atThreshold)).toEqual({
      method: 'image',
      score: 0.6,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
    expect(matchPerceptualImageEvidence(left, belowThreshold)).toBeNull();
  });

  it('counts fingerprint-less gallery entries as unmatched instead of dropping them', () => {
    const hashes = [
      `${ALGORITHM}:0000000000000011`,
      `${ALGORITHM}:0000000000000022`,
    ];
    const left = galleryItem([hashes[0], null, null, null, hashes[1]], 'f');
    const right = galleryItem(hashes, '1');
    expect(matchPerceptualImageEvidence(left, right)).toBeNull();
  });

  it('never compares perceptual evidence across Reddit and RSS items', () => {
    const left = redditPost([mediaRow({ perceptualHash: LANDSCAPE })]);
    const rss: ContentItem = {
      kind: 'rss_article',
      itemId: 'article-1',
      source: { kind: 'rss', id: 'feed-1' },
      title: 'Article',
      url: 'https://example.com/article',
      author: null,
      publishedAt: new Date('2026-12-17T12:00:00Z'),
      material: { summary: 's', content: 'c', publication: 'p' },
    };
    expect(matchPerceptualImageEvidence(left, rss)).toBeNull();
  });

  it('leaves exact SHA evidence first even when the perceptual hashes also match', () => {
    const left = redditPost([
      mediaRow({ id: 'left', sha256: SHA_A, perceptualHash: LANDSCAPE }),
    ]);
    const right = redditPost(
      [
        mediaRow({
          id: 'right',
          sha256: SHA_A,
          storedPath: 'media/images/copy.jpg',
          perceptualHash: RESIZED,
        }),
      ],
      'post-row-2',
    );
    expect(matchExactIdentity(left, right)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_CONSTANTS.version,
    });
  });
});
