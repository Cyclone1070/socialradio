import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import {
  computeLocalFeatures,
  parseLocalFeatures,
  serializeLocalFeatures,
} from '../../content/local-features';
import { matchLocalFeatureSets } from '../../content/local-feature-matching';
import { GROUPING_CONSTANTS } from './constants';
import {
  imageLocalFeatures,
  matchLocalFeatureImageEvidence,
} from './local-feature-evidence';

const SHA: string[] = Array.from({ length: 8 }, (_, index) =>
  (index + 1).toString(16).repeat(64),
).map((value) => value.slice(0, 64));

function localFixture(name: string): Buffer {
  return readFileSync(
    join(__dirname, '../../content/__fixtures__/local-features', name),
  );
}

async function payload(name: string): Promise<string> {
  const value = await computeLocalFeatures(localFixture(name));
  if (value === null) throw new Error(`fixture ${name} produced no features`);
  return value;
}

function mediaRow(overrides: Partial<PostMediaData> = {}): PostMediaData {
  return {
    id: 'media-1',
    position: 0,
    mediaKind: 'image',
    sourceUrl: 'https://i.redd.it/a.jpg',
    storedPath: 'media/images/a.jpg',
    sha256: SHA[0],
    width: 100,
    height: 100,
    fetchStatus: 'stored',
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
      postKind: 'gallery',
      body: 'body',
      comments: [],
      linkSnapshot: null,
      media,
    },
  };
}

function rssArticle(): RssContentItem {
  return {
    kind: 'rss_article',
    itemId: 'article-1',
    source: { kind: 'rss', id: 'feed-1' },
    title: 'Article',
    url: 'https://example.com/article',
    author: null,
    publishedAt: new Date('2026-12-17T12:00:00Z'),
    material: { summary: 's', content: 'c', publication: 'p' },
  };
}

function mediaFor(
  features: readonly (string | null | undefined)[],
  shaBase = 0,
): PostMediaData[] {
  return features.map((localFeatures, position) =>
    mediaRow({
      id: `media-${position}`,
      position,
      sourceUrl: `https://i.redd.it/${position}.jpg`,
      storedPath: `media/images/${position}.jpg`,
      sha256: SHA[(shaBase + position) % SHA.length],
      localFeatures,
    }),
  );
}

function pair(
  left: string | null | undefined,
  right: string | null | undefined,
) {
  return matchLocalFeatureImageEvidence(
    redditPost([mediaRow({ sha256: SHA[0], localFeatures: left })]),
    redditPost(
      [mediaRow({ sha256: SHA[1], localFeatures: right })],
      'post-row-2',
    ),
  );
}

describe('imageLocalFeatures', () => {
  let scene: string;
  let rotated: string;

  beforeAll(async () => {
    scene = await payload('scene.png');
    rotated = await payload('scene-rotated.png');
  });

  it('keeps valid features in media position order with missing entries as null', () => {
    const item = redditPost([
      mediaRow({
        id: 'late',
        position: 2,
        sha256: SHA[1],
        localFeatures: rotated,
      }),
      mediaRow({
        id: 'first',
        position: 0,
        sha256: SHA[0],
        localFeatures: scene,
      }),
      mediaRow({
        id: 'missing',
        position: 1,
        sha256: SHA[2],
        localFeatures: null,
      }),
    ]);
    expect(imageLocalFeatures(item)).toEqual([scene, null, rotated]);
  });

  it('normalizes invalid or legacy payloads to null without dropping entries', () => {
    const item = redditPost(
      mediaFor([
        'orb256-v1:',
        'orb256-v0:{}',
        'dhash64-v1:707373ba98f17124',
        '{"width":100}',
        'orb256-v1:not-json',
        scene,
      ]),
    );
    expect(imageLocalFeatures(item)).toEqual([
      null,
      null,
      null,
      null,
      null,
      scene,
    ]);
  });

  it('ignores failed, metadata-only and video rows and dedupes mirrored identities', () => {
    const item = redditPost([
      mediaRow({
        id: 'failed',
        position: 0,
        sha256: SHA[2],
        fetchStatus: 'failed',
        localFeatures: scene,
      }),
      mediaRow({
        id: 'metadata',
        position: 1,
        sha256: SHA[3],
        fetchStatus: 'metadata_only',
        localFeatures: scene,
      }),
      mediaRow({
        id: 'video',
        position: 2,
        mediaKind: 'video',
        sha256: SHA[4],
        localFeatures: scene,
      }),
      mediaRow({
        id: 'first-mirror',
        position: 3,
        sha256: SHA[0],
        localFeatures: null,
      }),
      mediaRow({
        id: 'second-mirror',
        position: 4,
        sha256: SHA[0],
        localFeatures: scene,
      }),
    ]);
    expect(imageLocalFeatures(item)).toEqual([scene]);
  });

  it('includes link-snapshot placeholders as null and returns empty for RSS', () => {
    const withSnapshot = redditPost([
      mediaRow({ position: 0, sha256: SHA[0], localFeatures: scene }),
    ]);
    withSnapshot.material.linkSnapshot = {
      status: 'ok',
      canonicalUrl: 'https://example.com/story',
      finalUrl: 'https://example.com/story',
      title: 'Story',
      siteName: 'Example',
      author: null,
      publishedAt: null,
      text: 'Text',
      truncated: false,
      images: [
        {
          position: 1,
          storedPath: 'link/images/a.jpg',
          sha256: SHA[1],
          width: 100,
          height: 100,
          caption: null,
          fetchStatus: 'stored',
        },
      ],
      failureCode: null,
      contentHash: 'hash',
    };
    expect(imageLocalFeatures(withSnapshot)).toEqual([scene, null]);
    expect(imageLocalFeatures(rssArticle())).toEqual([]);
  });
});

describe('matchLocalFeatureImageEvidence', () => {
  let scene: string;
  let rotated: string;
  let cropped: string;
  let croppedRotated: string;
  let unrelated: string;
  let noiseA: string;
  let noiseB: string;

  beforeAll(async () => {
    scene = await payload('scene.png');
    rotated = await payload('scene-rotated.png');
    cropped = await payload('scene-cropped.jpg');
    croppedRotated = await payload('scene-cropped-rotated.jpg');
    unrelated = await payload('unrelated.png');
    noiseA = await payload('noise-a.png');
    noiseB = await payload('noise-b.png');
  });

  function realPair(leftFeatures: string, rightFeatures: string) {
    return matchLocalFeatureImageEvidence(
      redditPost([mediaRow({ sha256: SHA[0], localFeatures: leftFeatures })]),
      redditPost(
        [mediaRow({ sha256: SHA[1], localFeatures: rightFeatures })],
        'post-row-2',
      ),
    );
  }

  it('matches rotated, cropped and cropped-rotated copies with image evidence in both orders', () => {
    for (const variant of [rotated, cropped, croppedRotated]) {
      const forward = realPair(scene, variant);
      const backward = realPair(variant, scene);
      expect(forward).not.toBeNull();
      expect(backward).not.toBeNull();
      expect(forward).toMatchObject({
        method: 'image',
        sameStory: true,
        methodVersion: GROUPING_CONSTANTS.version,
      });
      expect(typeof forward?.score).toBe('number');
      expect(forward?.score).toBeGreaterThan(0);
      expect(forward?.score).toBeLessThanOrEqual(1);
      expect(backward?.score).toBe(forward?.score);
      expect(GROUPING_CONSTANTS.version).toBe('v4');
    }
  });

  it('scores a single pair with the calibrated matcher result', () => {
    const left = parseLocalFeatures(scene);
    const right = parseLocalFeatures(rotated);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    const expected = matchLocalFeatureSets(left!, right!, {
      ratioTest: GROUPING_CONSTANTS.image.featureRatioTest,
      reprojectionTolerancePx:
        GROUPING_CONSTANTS.image.featureReprojectionThresholdPx,
      minInliers: GROUPING_CONSTANTS.image.featureMinInliers,
    });
    expect(expected).not.toBeNull();
    const result = realPair(scene, rotated);
    expect(result).not.toBeNull();
    expect(result?.score).toBe(expected?.score);
    expect(result?.score).toBeGreaterThan(0.1);
  });

  it('never matches unrelated real scenes, noise images or cross-kind RSS items', () => {
    expect(realPair(scene, unrelated)).toBeNull();
    expect(realPair(unrelated, scene)).toBeNull();
    expect(realPair(scene, noiseA)).toBeNull();
    expect(realPair(noiseA, noiseB)).toBeNull();
    expect(realPair(noiseB, noiseA)).toBeNull();
    const reddit = redditPost([
      mediaRow({ sha256: SHA[0], localFeatures: scene }),
    ]);
    expect(matchLocalFeatureImageEvidence(reddit, rssArticle())).toBeNull();
    const rssWithForcedMedia = {
      ...rssArticle(),
      material: {
        ...rssArticle().material,
        media: [mediaRow({ sha256: SHA[1], localFeatures: scene })],
      },
    } as unknown as ContentItem;
    expect(
      matchLocalFeatureImageEvidence(reddit, rssWithForcedMedia),
    ).toBeNull();
  });

  it('never matches missing, malformed, short, legacy or structurally invalid payloads', () => {
    const shortValid = serializeLocalFeatures({
      width: 100,
      height: 100,
      keypoints: [
        [10, 10],
        [20, 20],
        [30, 30],
        [40, 40],
      ],
      descriptors: new Uint8Array(128).fill(0x33),
    });
    const missingField = `orb256-v1:${JSON.stringify({
      width: 100,
      height: 100,
      keypoints: [[10, 10]],
    })}`;
    const shortDescriptorBytes = `orb256-v1:${JSON.stringify({
      width: 100,
      height: 100,
      keypoints: [[10, 10]],
      descriptors: Buffer.alloc(16).toString('base64'),
    })}`;
    const invalidValues = [
      null,
      undefined,
      '',
      '   ',
      'orb256-v1:',
      'orb256-v0:{}',
      'dhash64-v1:707373ba98f17124',
      '{"width":100,"height":100}',
      shortDescriptorBytes,
      missingField,
      scene.slice(0, Math.floor(scene.length / 2)),
    ];
    for (const invalid of invalidValues) {
      expect(pair(scene, invalid)).toBeNull();
      expect(pair(invalid, scene)).toBeNull();
    }
    expect(pair(shortValid, shortValid)).toBeNull();
    expect(realPair(scene, scene)).not.toBeNull();
  });

  it('aligns ordered unique galleries with missing entries as unmatched placeholders', () => {
    const identicalLeft = redditPost(mediaFor([scene, noiseA, noiseB], 0));
    const identicalRight = redditPost(
      mediaFor([scene, noiseA, noiseB], 3),
      'post-row-2',
    );
    const forward = matchLocalFeatureImageEvidence(
      identicalLeft,
      identicalRight,
    );
    const backward = matchLocalFeatureImageEvidence(
      identicalRight,
      identicalLeft,
    );
    expect(forward).not.toBeNull();
    expect(forward?.score).toBeGreaterThan(0);
    expect(forward?.score).toBeLessThanOrEqual(1);
    expect(backward).toEqual(forward);

    const reordered = redditPost(
      mediaFor([noiseB, noiseA, scene], 0),
      'post-row-2',
    );
    expect(matchLocalFeatureImageEvidence(identicalLeft, reordered)).toBeNull();

    const fiveWithPlaceholders = redditPost(
      mediaFor([null, null, scene, noiseA, noiseB], 0),
    );
    const three = redditPost(
      mediaFor([scene, noiseA, noiseB], 3),
      'post-row-2',
    );
    const two = redditPost(mediaFor([scene, noiseA], 3), 'post-row-2');
    const atThreshold = matchLocalFeatureImageEvidence(
      fiveWithPlaceholders,
      three,
    );
    expect(atThreshold).not.toBeNull();
    expect(atThreshold?.score).toBeGreaterThan(0);
    expect(
      matchLocalFeatureImageEvidence(fiveWithPlaceholders, two),
    ).toBeNull();

    const invalidPlaceholders = redditPost(
      mediaFor(['bad', null, scene, noiseA, noiseB], 0),
    );
    expect(
      matchLocalFeatureImageEvidence(invalidPlaceholders, three),
    ).not.toBeNull();
  });

  it('counts gallery entries by unique ordered stored identity and ignores mirrors', () => {
    const duplicated = redditPost([
      mediaRow({
        id: 'first',
        position: 0,
        sha256: SHA[0],
        localFeatures: scene,
      }),
      mediaRow({
        id: 'mirror',
        position: 1,
        sha256: SHA[0],
        localFeatures: rotated,
      }),
      mediaRow({
        id: 'second',
        position: 2,
        sha256: SHA[1],
        localFeatures: noiseA,
      }),
    ]);
    expect(imageLocalFeatures(duplicated)).toEqual([scene, noiseA]);
    const right = redditPost(
      [
        mediaRow({ sha256: SHA[2], localFeatures: scene }),
        mediaRow({
          position: 1,
          sha256: SHA[3],
          localFeatures: noiseA,
          storedPath: 'media/images/b.jpg',
        }),
      ],
      'post-row-2',
    );
    expect(matchLocalFeatureImageEvidence(duplicated, right)).not.toBeNull();
  });

  it('does not match a gallery whose only matching entry is below the overlap threshold', () => {
    const left = redditPost(mediaFor([scene, noiseA, noiseB], 0));
    const right = redditPost(
      [mediaRow({ sha256: SHA[4], localFeatures: scene })],
      'post-row-2',
    );
    expect(matchLocalFeatureImageEvidence(left, right)).toBeNull();
  });
});
