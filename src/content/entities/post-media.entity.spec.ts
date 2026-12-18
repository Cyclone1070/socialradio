import { PostMedia } from './post-media.entity';
import { serializeLocalFeatures } from '../local-features';

function localFeaturesPayload(): string {
  return serializeLocalFeatures({
    width: 120,
    height: 90,
    keypoints: [
      [10, 20],
      [30, 40],
    ],
    descriptors: new Uint8Array(64).fill(0x5a),
  });
}

describe('PostMedia', () => {
  it('encapsulates gallery and link-preview media metadata', () => {
    const media = new PostMedia(
      'post-1',
      0,
      'image',
      'https://i.redd.it/abc.jpeg',
      'reddit/images/hash.jpeg',
      'a'.repeat(64),
      1080,
      720,
      'stored',
      'media-1',
    );

    expect(media.id).toBe('media-1');
    expect(media.postId).toBe('post-1');
    expect(media.position).toBe(0);
    expect(media.mediaKind).toBe('image');
    expect(media.sourceUrl).toBe('https://i.redd.it/abc.jpeg');
    expect(media.storedPath).toBe('reddit/images/hash.jpeg');
    expect(media.sha256).toBe('a'.repeat(64));
    expect(media.width).toBe(1080);
    expect(media.height).toBe(720);
    expect(media.fetchStatus).toBe('stored');
  });

  it('supports nullable metadata and trims URLs and keys', () => {
    const media = new PostMedia();
    expect(media.storedPath).toBeNull();
    expect(media.sha256).toBeNull();
    expect(media.width).toBeNull();
    expect(media.height).toBeNull();
    expect(media.localFeatures).toBeNull();

    media.postId = '  post-1  ';
    media.position = 2;
    media.mediaKind = 'link_preview';
    media.sourceUrl = '  https://example.com/image.png  ';
    media.storedPath = '  reddit/images/abc.png  ';
    media.sha256 = 'b'.repeat(64);
    media.width = 800;
    media.height = 600;
    media.fetchStatus = 'metadata_only';

    expect(media.postId).toBe('post-1');
    expect(media.position).toBe(2);
    expect(media.mediaKind).toBe('link_preview');
    expect(media.sourceUrl).toBe('https://example.com/image.png');
    expect(media.storedPath).toBe('reddit/images/abc.png');
    expect(media.fetchStatus).toBe('metadata_only');

    media.storedPath = null;
    media.width = null;
    expect(media.storedPath).toBeNull();
    expect(media.width).toBeNull();
  });

  it('normalizes and validates perceptual hashes', () => {
    const media = new PostMedia();
    expect(media.perceptualHash).toBeNull();

    media.perceptualHash = '  DHASH64-V1:ABCDEF0123456789  ';
    expect(media.perceptualHash).toBe('dhash64-v1:abcdef0123456789');

    media.perceptualHash = '   ';
    expect(media.perceptualHash).toBeNull();

    media.perceptualHash = 'dhash64-v1:00000000000003ff';
    expect(media.perceptualHash).toBe('dhash64-v1:00000000000003ff');

    media.perceptualHash = null;
    expect(media.perceptualHash).toBeNull();

    for (const invalid of [
      'dhash64-v1:abc',
      'other-algo:0000000000000000',
      'not-a-hash',
    ]) {
      expect(() => {
        media.perceptualHash = invalid;
      }).toThrow('PostMedia perceptualHash');
    }
  });

  it('normalizes and validates OCR text and confidence', () => {
    const media = new PostMedia();
    expect(media.ocrText).toBeNull();
    expect(media.ocrConfidence).toBeNull();

    media.ocrText = '  city council approves new light rail line  ';
    media.ocrConfidence = 0.96;
    expect(media.ocrText).toBe('city council approves new light rail line');
    expect(media.ocrConfidence).toBe(0.96);

    media.ocrText = '   ';
    expect(media.ocrText).toBeNull();
    media.ocrText = null;
    expect(media.ocrText).toBeNull();
    media.ocrConfidence = 0;
    expect(media.ocrConfidence).toBe(0);
    media.ocrConfidence = 1;
    expect(media.ocrConfidence).toBe(1);
    media.ocrConfidence = null;
    expect(media.ocrConfidence).toBeNull();

    for (const invalid of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => {
        media.ocrConfidence = invalid;
      }).toThrow('PostMedia ocrConfidence');
    }
    expect(() => {
      media.ocrText = 'x'.repeat(2001);
    }).toThrow('PostMedia ocrText');
    media.ocrText = 'x'.repeat(2000);
    expect(media.ocrText).toHaveLength(2000);
  });

  it('normalizes and validates local feature payloads', () => {
    const media = new PostMedia();
    const payload = localFeaturesPayload();

    media.localFeatures = `  ${payload}  `;
    expect(media.localFeatures).toBe(payload);
    media.localFeatures = '   ';
    expect(media.localFeatures).toBeNull();
    media.localFeatures = null;
    expect(media.localFeatures).toBeNull();

    for (const invalid of [
      'dhash64-v1:707373ba98f17124',
      'orb256-v1:',
      'orb256-v1:{"width":120}',
      'orb256-v0:{}',
      'not-features',
      `orb256-v1:${'x'.repeat(70_000)}`,
    ]) {
      expect(() => {
        media.localFeatures = invalid;
      }).toThrow('PostMedia localFeatures');
    }
  });

  it('rejects invalid kinds, statuses, positions and required text', () => {
    const media = new PostMedia();
    expect(() => {
      media.mediaKind = 'audio' as never;
    }).toThrow('Invalid post media kind');
    expect(() => {
      media.fetchStatus = 'pending' as never;
    }).toThrow('Invalid post media fetch status');
    expect(() => {
      media.position = -1;
    }).toThrow('PostMedia position');
    expect(() => {
      media.position = 1.5;
    }).toThrow('PostMedia position');
    expect(() => {
      media.postId = '   ';
    }).toThrow('PostMedia postId cannot be empty');
    expect(() => {
      media.sourceUrl = '   ';
    }).toThrow('PostMedia sourceUrl cannot be empty');
    expect(() => {
      media.width = 0;
    }).toThrow('PostMedia width');
    expect(() => {
      media.height = -1;
    }).toThrow('PostMedia height');
  });
});
