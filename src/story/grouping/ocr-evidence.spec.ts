import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import type { PostMediaData } from '../../content/types/post-media.types';
import { OCR_MIN_MEAN_CONFIDENCE, recognizeImageText } from '../../content/ocr';
import { GROUPING_CONSTANTS } from './constants';
import { GROUPING_METHOD_VERSION } from './match.types';
import { imageOcrTexts, matchOcrImageEvidence } from './ocr-evidence';

jest.setTimeout(30_000); // real tesseract can exceed Jest's 5 s default on CI

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const FIXTURES = join(__dirname, '../../content/__fixtures__/ocr');
const TESSDATA = join(FIXTURES, 'tessdata');

async function recognize(name: string) {
  const result = await recognizeImageText(readFileSync(join(FIXTURES, name)), {
    tessdataDir: TESSDATA,
    timeoutMs: 15_000,
  });
  if (!result) throw new Error(`fixture ${name} was not recognized`);
  return result;
}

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
    ocrText: null,
    ocrConfidence: null,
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

function ocrPost(
  text: string | null | undefined,
  confidence: number | null | undefined,
  sha: string,
  itemId = 'post-row-1',
  overrides: Partial<PostMediaData> = {},
): RedditContentItem {
  return redditPost(
    [
      mediaRow({
        sha256: sha,
        storedPath: `media/images/${sha.slice(0, 4)}.jpg`,
        ocrText: text,
        ocrConfidence: confidence,
        ...overrides,
      }),
    ],
    itemId,
  );
}

function ocrMatch(
  leftText: string | null | undefined,
  rightText: string | null | undefined,
  leftConfidence = 0.9,
  rightConfidence = 0.9,
) {
  return matchOcrImageEvidence(
    ocrPost(leftText, leftConfidence, SHA_A),
    ocrPost(rightText, rightConfidence, SHA_B, 'post-row-2'),
  );
}

describe('matchOcrImageEvidence with real rendered fixtures', () => {
  it('matches normalized OCR text from a light PNG and a cropped dark JPEG', async () => {
    const light = await recognize('headline-light.png');
    const dark = await recognize('headline-dark-cropped.jpg');
    const left = ocrPost(light.text, light.confidence, SHA_A);
    const right = ocrPost(dark.text, dark.confidence, SHA_B, 'post-row-2');

    expect(matchOcrImageEvidence(left, right)).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_METHOD_VERSION,
    });
  });

  it('does not match a different rendered headline', async () => {
    const light = await recognize('headline-light.png');
    const other = await recognize('other-headline.png');
    expect(
      matchOcrImageEvidence(
        ocrPost(light.text, light.confidence, SHA_A),
        ocrPost(other.text, other.confidence, SHA_B, 'post-row-2'),
      ),
    ).toBeNull();
  });
});

describe('OCR text usability and calibration boundaries', () => {
  it('matches at exactly the calibrated Jaccard threshold and rejects just below it', () => {
    const five = 'apricot banana cherry damson elder';
    const subsetThree = 'apricot banana cherry';
    const shareThreeOfFour = 'apricot banana cherry fig';

    expect(ocrMatch(five, five, 0.9, 0.9)?.score).toBe(1);
    expect(ocrMatch(five, subsetThree)).toEqual({
      method: 'image',
      score: GROUPING_CONSTANTS.image.ocrJaccardThreshold,
      sameStory: true,
      methodVersion: GROUPING_METHOD_VERSION,
    });
    expect(ocrMatch(five, shareThreeOfFour)).toBeNull();
  });

  it('requires the calibrated minimum character count and word count', () => {
    const exactly20 = 'alpha beta gamma xxx';
    const short19 = 'alpha beta gamma xx';
    expect(exactly20).toHaveLength(GROUPING_CONSTANTS.image.ocrMinChars);
    expect(short19).toHaveLength(GROUPING_CONSTANTS.image.ocrMinChars - 1);
    expect(ocrMatch(exactly20, exactly20)).not.toBeNull();
    expect(ocrMatch(short19, short19)).toBeNull();
    expect(ocrMatch('breaking news', 'breaking news')).toBeNull();
    expect(
      ocrMatch(
        'internationalization telecommunications',
        'internationalization telecommunications',
      ),
    ).toBeNull();
  });

  it('requires stored confidence at or above the extraction floor', () => {
    const text = 'alpha beta gamma delta echo foxtrot';
    expect(
      ocrMatch(text, text, OCR_MIN_MEAN_CONFIDENCE, OCR_MIN_MEAN_CONFIDENCE),
    ).not.toBeNull();
    expect(ocrMatch(text, text, 0.59, 0.9)).toBeNull();
    expect(ocrMatch(text, text, 0.9, 0.59)).toBeNull();
    expect(ocrMatch(text, text, 2, 0.9)).toBeNull();
    expect(ocrMatch(text, text, Number.NaN, 0.9)).toBeNull();
    expect(ocrMatch(text, null, 0.9, 0.9)).toBeNull();
  });

  it('returns null for missing, empty, malformed or legacy OCR rows', () => {
    const text = 'alpha beta gamma delta echo foxtrot';
    expect(ocrMatch(text, '   ', 0.9, 0.9)).toBeNull();
    expect(ocrMatch(text, '!!!', 0.9, 0.9)).toBeNull();
    expect(
      matchOcrImageEvidence(ocrPost(text, 0.9, SHA_A), redditPost([])),
    ).toBeNull();
    expect(
      matchOcrImageEvidence(
        ocrPost(undefined, undefined, SHA_A),
        ocrPost(undefined, undefined, SHA_B, 'post-row-2'),
      ),
    ).toBeNull();
    expect(
      matchOcrImageEvidence(
        ocrPost(123 as unknown as string, 0.9, SHA_A),
        ocrPost(text, 0.9, SHA_B, 'post-row-2'),
      ),
    ).toBeNull();
  });

  it('ignores failed, metadata-only, video and mirrored duplicate rows safely', () => {
    const text = 'alpha beta gamma delta echo foxtrot';
    const left = redditPost([
      mediaRow({
        id: 'failed',
        position: 0,
        mediaKind: 'video',
        ocrText: text,
        ocrConfidence: 0.99,
      }),
      mediaRow({
        id: 'ok',
        position: 1,
        sha256: SHA_A,
        ocrText: text,
        ocrConfidence: 0.9,
      }),
      mediaRow({
        id: 'mirror',
        position: 2,
        sha256: SHA_A,
        ocrText: text,
        ocrConfidence: 0.9,
      }),
    ]);
    expect(imageOcrTexts(left)).toEqual([text]);
    expect(
      matchOcrImageEvidence(left, ocrPost(text, 0.9, SHA_B, 'post-row-2')),
    ).toEqual({
      method: 'image',
      score: 1,
      sameStory: true,
      methodVersion: GROUPING_METHOD_VERSION,
    });
  });

  it('keeps OCR gallery ordering and placeholders aligned with unique images', () => {
    const t1 = 'alpha beta gamma delta echo';
    const t2 = 'foxtrot golf hotel india juliet';
    const t3 = 'kilo lima mike november oscar';
    const gallery = (
      texts: (string | null)[],
      prefix: string,
      itemId: string,
    ) =>
      redditPost(
        texts.map((text, position) =>
          mediaRow({
            id: `${itemId}-${position}`,
            position,
            sourceUrl: `https://i.redd.it/${position}.png`,
            storedPath: `media/images/${itemId}-${position}.png`,
            sha256: `${prefix}${String(position).repeat(64 - prefix.length)}`,
            ocrText: text,
            ocrConfidence: text === null ? null : 0.9,
          }),
        ),
        itemId,
      );
    const left = gallery([t1, t2, t3], '1', 'gallery-left');
    const swapped = gallery([t2, t1, t3], '2', 'gallery-swapped');
    const reversed = gallery([t3, t2, t1], '3', 'gallery-reversed');
    expect(matchOcrImageEvidence(left, swapped)?.score).toBe(2 / 3);
    expect(matchOcrImageEvidence(left, reversed)).toBeNull();
    const withPhoto = gallery([t1, null], '4', 'gallery-photo');
    expect(
      matchOcrImageEvidence(withPhoto, gallery([t1], '5', 'gallery-single')),
    ).toBeNull();
  });

  it('never matches OCR evidence across kinds or on RSS items', () => {
    const text = 'alpha beta gamma delta echo foxtrot';
    const rss: RssContentItem = {
      kind: 'rss_article',
      itemId: 'article-1',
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
    expect(matchOcrImageEvidence(ocrPost(text, 0.9, SHA_A), rss)).toBeNull();
    const rssWithForcedMedia = {
      ...rss,
      material: {
        ...rss.material,
        media: [mediaRow({ sha256: SHA_B, ocrText: text, ocrConfidence: 0.9 })],
      },
    } as unknown as ContentItem;
    expect(imageOcrTexts(rssWithForcedMedia)).toEqual([]);
    expect(
      matchOcrImageEvidence(ocrPost(text, 0.9, SHA_A), rssWithForcedMedia),
    ).toBeNull();
  });

  it('keeps uncertain partial word overlap below the calibrated threshold separate', () => {
    expect(
      ocrMatch(
        'city council approves light rail line vote',
        'museum announces summer exhibit local maps',
      ),
    ).toBeNull();
    expect(
      ocrMatch(
        'city council approves rapid transit line',
        'city council rejects slow ferry line',
      ),
    ).toBeNull();
  });
});
