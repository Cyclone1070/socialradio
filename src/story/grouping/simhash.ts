import { createHash } from 'node:crypto';
import { GROUPING_CONSTANTS } from './constants';
import { wordShingles } from './text';

const { maxHammingDistance } = GROUPING_CONSTANTS.text.simhash;

const BITS = 64;
const MASK_64 = (1n << 64n) - 1n;

export type SimHashInput = string | ReadonlySet<string>;

export interface SimHashNearDuplicateResult {
  hammingDistance: number;
  nearDuplicate: boolean;
}

function features(input: SimHashInput): ReadonlySet<string> {
  return typeof input === 'string' ? wordShingles(input) : input;
}

/** Deterministic 64-bit SimHash over word shingles (or an existing set). */
export function simhash64(input: SimHashInput): bigint {
  const shingles = features(input);
  if (shingles.size === 0) {
    return 0n;
  }
  const weights = new Array<number>(BITS).fill(0);
  for (const shingle of shingles) {
    const hash = createHash('sha256')
      .update(shingle, 'utf8')
      .digest()
      .readBigUInt64BE(0);
    for (let bit = 0; bit < BITS; bit += 1) {
      const weight = ((hash >> BigInt(bit)) & 1n) === 1n ? 1 : -1;
      weights[bit] += weight;
    }
  }
  let signature = 0n;
  for (let bit = 0; bit < BITS; bit += 1) {
    if (weights[bit] > 0) {
      signature |= 1n << BigInt(bit);
    }
  }
  return signature;
}

export function hammingDistance64(left: bigint, right: bigint): number {
  let xor = (left ^ right) & MASK_64;
  let distance = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    distance += 1;
  }
  return distance;
}

export function simhashNearDuplicate(
  left: SimHashInput,
  right: SimHashInput,
): SimHashNearDuplicateResult {
  const leftShingles = features(left);
  const rightShingles = features(right);
  const hammingDistance = hammingDistance64(
    simhash64(leftShingles),
    simhash64(rightShingles),
  );
  const hasFeatures = leftShingles.size > 0 && rightShingles.size > 0;
  return {
    hammingDistance,
    nearDuplicate: hasFeatures && hammingDistance <= maxHammingDistance,
  };
}
