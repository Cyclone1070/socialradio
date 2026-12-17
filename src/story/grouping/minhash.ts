import { createHash } from 'node:crypto';
import { GROUPING_CONSTANTS } from './constants';

const { signatureLength, bands, rows, verifyJaccardThreshold } =
  GROUPING_CONSTANTS.text.minhash;

// 2^31 - 1 is prime, so universal hashing stays exact in JS numbers with the
// split multiplication below. The empty-set sentinel sits just outside the
// reachable value range.
const MOD = 2_147_483_647;
const EMPTY_SIGNATURE_VALUE = MOD;
const SPLIT = 65_536;

interface MinHashPermutation {
  readonly a: number;
  readonly b: number;
}

export interface MinHashNearDuplicateResult {
  candidate: boolean;
  verified: boolean;
  estimatedJaccard: number;
  jaccard: number;
}

function multiplyMod(left: number, right: number): number {
  const high = Math.floor(right / SPLIT);
  const low = right - high * SPLIT;
  return (((left * high) % MOD) * SPLIT + left * low) % MOD;
}

function hashShingle(shingle: string): number {
  return (
    createHash('sha256').update(shingle, 'utf8').digest().readUInt32BE(0) % MOD
  );
}

function buildPermutations(): readonly MinHashPermutation[] {
  return Array.from({ length: signatureLength }, (_, index) => {
    const digest = createHash('sha256')
      .update('minhash-permutation:' + index, 'utf8')
      .digest();
    return {
      a: 1 + (digest.readUInt32BE(0) % (MOD - 1)),
      b: digest.readUInt32BE(4) % MOD,
    };
  });
}

const PERMUTATIONS = buildPermutations();

export function minhashSignature(shingles: ReadonlySet<string>): number[] {
  if (shingles.size === 0) {
    return new Array<number>(signatureLength).fill(EMPTY_SIGNATURE_VALUE);
  }
  const signature = new Array<number>(signatureLength).fill(MOD);
  for (const shingle of shingles) {
    const value = hashShingle(shingle);
    for (let index = 0; index < signatureLength; index += 1) {
      const permutation = PERMUTATIONS[index];
      const candidate =
        (multiplyMod(permutation.a, value) + permutation.b) % MOD;
      if (candidate < signature[index]) {
        signature[index] = candidate;
      }
    }
  }
  return signature;
}

function assertSignature(signature: readonly number[], label: string): void {
  if (signature.length !== signatureLength) {
    throw new RangeError(
      label + ' signature must have ' + signatureLength + ' values',
    );
  }
}

function isEmptySignature(signature: readonly number[]): boolean {
  return signature.every((value) => value === EMPTY_SIGNATURE_VALUE);
}

export function lshBandKeys(signature: readonly number[]): string[] {
  assertSignature(signature, 'LSH');
  const keys: string[] = [];
  for (let band = 0; band < bands; band += 1) {
    const start = band * rows;
    const bandValues = signature.slice(start, start + rows).join(',');
    keys.push('band:' + band + ':' + bandValues);
  }
  return keys;
}

export function signatureJaccardEstimate(
  left: readonly number[],
  right: readonly number[],
): number {
  assertSignature(left, 'Left');
  assertSignature(right, 'Right');
  if (isEmptySignature(left) || isEmptySignature(right)) {
    return 0;
  }
  let matching = 0;
  for (let index = 0; index < signatureLength; index += 1) {
    if (left[index] === right[index]) {
      matching += 1;
    }
  }
  return matching / signatureLength;
}

/**
 * Exact Jaccard similarity over the full shingle sets. Empty sets carry no
 * similarity evidence, including empty against empty.
 */
export function jaccard(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): number {
  if (left.size === 0 || right.size === 0) {
    return 0;
  }
  const smaller = left.size <= right.size ? left : right;
  const larger = left.size <= right.size ? right : left;
  let intersection = 0;
  for (const value of smaller) {
    if (larger.has(value)) {
      intersection += 1;
    }
  }
  return intersection / (left.size + right.size - intersection);
}

export function minhashNearDuplicate(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): MinHashNearDuplicateResult {
  if (left.size === 0 || right.size === 0) {
    return {
      candidate: false,
      verified: false,
      estimatedJaccard: 0,
      jaccard: 0,
    };
  }
  const leftSignature = minhashSignature(left);
  const rightSignature = minhashSignature(right);
  const estimatedJaccard = signatureJaccardEstimate(
    leftSignature,
    rightSignature,
  );
  const leftKeys = new Set(lshBandKeys(leftSignature));
  const candidate = lshBandKeys(rightSignature).some((key) =>
    leftKeys.has(key),
  );
  const exactJaccard = jaccard(left, right);
  return {
    candidate,
    verified: candidate && exactJaccard >= verifyJaccardThreshold,
    estimatedJaccard,
    jaccard: exactJaccard,
  };
}
