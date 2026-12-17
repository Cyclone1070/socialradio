import { GROUPING_CONSTANTS } from './constants';
import {
  jaccard,
  lshBandKeys,
  minhashNearDuplicate,
  minhashSignature,
  signatureJaccardEstimate,
} from './minhash';
import { wordShingles } from './text';

const { minhash } = GROUPING_CONSTANTS.text;

function words(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => prefix + index);
}

function shinglesFor(blocks: string[][]): Set<string> {
  return wordShingles(blocks.flat().join(' '));
}

const firstBlock = words('alpha', 30);
const secondBlock = words('beta', 30);
const baseWords = words('topic', 80);
const editedWords = [...baseWords];
editedWords[40] = 'replacement';

const base = shinglesFor([baseWords]);
const edited = shinglesFor([editedWords]);
const originalOrder = shinglesFor([firstBlock, secondBlock]);
const reordered = shinglesFor([secondBlock, firstBlock]);
const unrelated = shinglesFor([words('gamma', 80)]);

describe('minhashSignature', () => {
  it('produces a deterministic signature of the configured length', () => {
    const signature = minhashSignature(base);
    expect(signature).toHaveLength(minhash.signatureLength);
    expect(minhashSignature(base)).toEqual(signature);
    expect(minhashSignature(new Set([...base].reverse()))).toEqual(signature);
    for (const value of signature) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(2 ** 31 - 1);
    }
  });
});

describe('lshBandKeys', () => {
  it('returns one bucket key per band', () => {
    const signature = minhashSignature(base);
    const keys = lshBandKeys(signature);
    expect(keys).toHaveLength(minhash.bands);
    expect(lshBandKeys([...signature])).toEqual(keys);
    expect(new Set(keys).size).toBe(minhash.bands);
  });

  it('shares a bucket key for near-duplicate sets and none for unrelated sets', () => {
    const keys = lshBandKeys(minhashSignature(base));
    const nearKeys = lshBandKeys(minhashSignature(edited));
    const unrelatedKeys = lshBandKeys(minhashSignature(unrelated));
    expect(keys.some((key) => nearKeys.includes(key))).toBe(true);
    expect(keys.some((key) => unrelatedKeys.includes(key))).toBe(false);
  });

  it('rejects a signature with the wrong length', () => {
    expect(() => lshBandKeys([1, 2, 3])).toThrow(RangeError);
  });
});

describe('signatureJaccardEstimate', () => {
  it('estimates similarity from equal signature positions', () => {
    const left = minhashSignature(base);
    const right = minhashSignature(edited);
    const matchingPositions = left.filter(
      (value, index) => value === right[index],
    ).length;
    expect(signatureJaccardEstimate(left, right)).toBeCloseTo(
      matchingPositions / minhash.signatureLength,
      10,
    );
    expect(signatureJaccardEstimate(left, left)).toBe(1);
  });

  it('rejects mismatched or malformed signatures', () => {
    const signature = minhashSignature(base);
    expect(() =>
      signatureJaccardEstimate(signature, signature.slice(1)),
    ).toThrow(RangeError);
    expect(() => signatureJaccardEstimate([1, 2], [1, 2])).toThrow(RangeError);
  });
});

describe('jaccard', () => {
  it('computes exact Jaccard similarity from the full sets', () => {
    expect(jaccard(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(
      1 / 3,
      10,
    );
    expect(jaccard(new Set(['a']), new Set(['a']))).toBe(1);
    expect(jaccard(new Set(['a']), new Set(['b']))).toBe(0);
  });

  it('treats empty sets as carrying no similarity evidence', () => {
    expect(jaccard(new Set<string>(), new Set<string>())).toBe(0);
    expect(jaccard(new Set<string>(), new Set(['a']))).toBe(0);
    expect(jaccard(new Set(['a']), new Set<string>())).toBe(0);
  });
});

describe('minhashNearDuplicate', () => {
  it('joins identical shingle sets', () => {
    expect(minhashNearDuplicate(base, new Set(base))).toEqual({
      candidate: true,
      verified: true,
      estimatedJaccard: 1,
      jaccard: 1,
    });
  });

  it('joins a small edit near duplicate', () => {
    const result = minhashNearDuplicate(base, edited);
    expect(result.candidate).toBe(true);
    expect(result.jaccard).toBeGreaterThanOrEqual(
      minhash.verifyJaccardThreshold,
    );
    expect(result.estimatedJaccard).toBeGreaterThan(
      minhash.candidateJaccardThreshold,
    );
    expect(result.verified).toBe(true);
  });

  it('joins reordered text', () => {
    const result = minhashNearDuplicate(originalOrder, reordered);
    expect(result.candidate).toBe(true);
    expect(result.jaccard).toBeGreaterThanOrEqual(
      minhash.verifyJaccardThreshold,
    );
    expect(result.verified).toBe(true);
  });

  it('keeps unrelated sets apart', () => {
    const result = minhashNearDuplicate(base, unrelated);
    expect(result.jaccard).toBe(0);
    expect(result.candidate).toBe(false);
    expect(result.verified).toBe(false);
  });

  it('verifies exactly at the threshold and rejects the value below it', () => {
    const threshold = minhash.verifyJaccardThreshold;
    const left = new Set(
      Array.from({ length: 42 }, (_, index) => 'shared-' + index),
    );
    const atThreshold = new Set(
      Array.from({ length: 34 }, (_, index) => 'shared-' + index),
    );
    for (let index = 0; index < 8; index += 1) {
      atThreshold.add('at-extra-' + index);
    }
    const belowThreshold = new Set(
      Array.from({ length: 33 }, (_, index) => 'shared-' + index),
    );
    for (let index = 0; index < 8; index += 1) {
      belowThreshold.add('below-extra-' + index);
    }

    expect(jaccard(left, atThreshold)).toBeCloseTo(threshold, 12);
    const at = minhashNearDuplicate(left, atThreshold);
    expect(at.candidate).toBe(true);
    expect(at.verified).toBe(true);

    expect(jaccard(left, belowThreshold)).toBeLessThan(threshold);
    const below = minhashNearDuplicate(left, belowThreshold);
    expect(below.verified).toBe(false);
  });

  it('never verifies empty shingle sets', () => {
    const empty = new Set<string>();
    const signature = minhashSignature(empty);
    expect(signature).toHaveLength(minhash.signatureLength);
    expect(signatureJaccardEstimate(signature, signature)).toBe(0);
    expect(lshBandKeys(signature)).toHaveLength(minhash.bands);
    expect(minhashNearDuplicate(empty, empty)).toEqual({
      candidate: false,
      verified: false,
      estimatedJaccard: 0,
      jaccard: 0,
    });
    expect(minhashNearDuplicate(empty, base)).toEqual({
      candidate: false,
      verified: false,
      estimatedJaccard: 0,
      jaccard: 0,
    });
  });
});
