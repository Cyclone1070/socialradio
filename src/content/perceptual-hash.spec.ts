import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PERCEPTUAL_HASH_ALGORITHM,
  PERCEPTUAL_HASH_BITS,
  computePerceptualHash,
  isValidPerceptualHash,
  perceptualHashHammingDistance,
} from './perceptual-hash';

function fixture(name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', 'perceptual-hash', name));
}

const ALGORITHM = 'dhash64-v1';
const LANDSCAPE = `${ALGORITHM}:707373ba98f17124`;
const RESIZED = `${ALGORITHM}:717273ba98f0716c`;
const CROPPED = `${ALGORITHM}:717373bb99d07164`;
const UNRELATED = `${ALGORITHM}:2a5a70b1726cd5ad`;
const ZERO = `${ALGORITHM}:0000000000000000`;
const DISTANCE_10 = `${ALGORITHM}:00000000000003ff`;
const DISTANCE_11 = `${ALGORITHM}:00000000000007ff`;
const ALL_ONES = `${ALGORITHM}:ffffffffffffffff`;

describe('computePerceptualHash', () => {
  it('decodes a real PNG into the calibrated 64-bit dHash', () => {
    expect(PERCEPTUAL_HASH_ALGORITHM).toBe(ALGORITHM);
    expect(PERCEPTUAL_HASH_BITS).toBe(64);
    expect(computePerceptualHash(fixture('landscape.png'))).toBe(LANDSCAPE);
  });

  it('decodes a real JPEG and keeps a recompressed copy at the same fingerprint', () => {
    expect(computePerceptualHash(fixture('landscape-recompressed.jpg'))).toBe(
      LANDSCAPE,
    );
  });

  it('keeps resized and mildly cropped copies inside the calibrated cutoff', () => {
    const resized = computePerceptualHash(fixture('landscape-resized.jpg'));
    const cropped = computePerceptualHash(fixture('landscape-cropped.jpg'));
    expect(resized).toBe(RESIZED);
    expect(cropped).toBe(CROPPED);
    expect(perceptualHashHammingDistance(LANDSCAPE, resized)).toBe(5);
    expect(perceptualHashHammingDistance(LANDSCAPE, cropped)).toBe(6);
  });

  it('places an unrelated image far outside the 10-bit cutoff', () => {
    expect(computePerceptualHash(fixture('unrelated.png'))).toBe(UNRELATED);
    expect(perceptualHashHammingDistance(LANDSCAPE, UNRELATED)).toBe(28);
  });

  it('returns null without throwing for unsupported, corrupt or truncated bytes', () => {
    expect(computePerceptualHash(fixture('unsupported.gif'))).toBeNull();
    expect(computePerceptualHash(fixture('unsupported.webp'))).toBeNull();
    expect(
      computePerceptualHash(Buffer.from('<html>not an image</html>')),
    ).toBeNull();
    expect(computePerceptualHash(Buffer.alloc(0))).toBeNull();
    expect(
      computePerceptualHash(Buffer.from([0xff, 0xd8, 0xff, 0x00])),
    ).toBeNull();
    const png = fixture('landscape.png');
    expect(computePerceptualHash(png.subarray(0, png.length - 100))).toBeNull();
  });
});

describe('perceptualHashHammingDistance', () => {
  it('counts differing bits between valid fingerprints', () => {
    expect(perceptualHashHammingDistance(ZERO, ZERO)).toBe(0);
    expect(perceptualHashHammingDistance(ZERO, DISTANCE_10)).toBe(10);
    expect(perceptualHashHammingDistance(ZERO, DISTANCE_11)).toBe(11);
    expect(perceptualHashHammingDistance(ZERO, ALL_ONES)).toBe(64);
    expect(perceptualHashHammingDistance(ALL_ONES, ZERO)).toBe(64);
  });

  it('rejects missing, short, malformed and other-algorithm fingerprints', () => {
    expect(isValidPerceptualHash(LANDSCAPE)).toBe(true);
    for (const invalid of [
      null,
      undefined,
      '',
      `${ALGORITHM}:`,
      `${ALGORITHM}:00000000000003f`,
      `${ALGORITHM}:00000000000003fff`,
      `${ALGORITHM}:gggggggggggggggg`,
      'dhash32-v1:00000000000003ff',
      '00000000000003ff',
      123,
    ]) {
      expect(isValidPerceptualHash(invalid)).toBe(false);
      expect(perceptualHashHammingDistance(LANDSCAPE, invalid)).toBeNull();
      expect(perceptualHashHammingDistance(invalid, LANDSCAPE)).toBeNull();
    }
  });
});
