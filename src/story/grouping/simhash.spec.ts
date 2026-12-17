import { GROUPING_CONSTANTS } from './constants';
import { hammingDistance64, simhash64, simhashNearDuplicate } from './simhash';
import { wordShingles } from './text';

const { simhash } = GROUPING_CONSTANTS.text;

const baseWords = Array.from({ length: 80 }, (_, index) => 'topic' + index);
const baseText = baseWords.join(' ');
const editedWords = [...baseWords];
editedWords[40] = 'different';
const editedText = editedWords.join(' ');
const unrelatedText = Array.from(
  { length: 80 },
  (_, index) => 'elsewhere' + index,
).join(' ');

describe('simhash64', () => {
  it('returns a deterministic 64-bit signature for text and for its shingles', () => {
    const signature = simhash64(baseText);
    expect(typeof signature).toBe('bigint');
    expect(simhash64(baseText)).toBe(signature);
    expect(simhash64(wordShingles(baseText))).toBe(signature);
    expect(signature).toBeGreaterThanOrEqual(0n);
    expect(signature).toBeLessThan(1n << 64n);
  });

  it('returns zero for input without shingles', () => {
    expect(simhash64('')).toBe(0n);
    expect(simhash64('too short')).toBe(0n);
    expect(simhash64(new Set<string>())).toBe(0n);
  });
});

describe('hammingDistance64', () => {
  it('counts differing bits across the 64-bit vector', () => {
    expect(hammingDistance64(0n, 0n)).toBe(0);
    expect(hammingDistance64(0b1010n, 0b0101n)).toBe(4);
    expect(hammingDistance64((1n << 64n) - 1n, 0n)).toBe(64);
  });
});

describe('simhashNearDuplicate', () => {
  it('reports identical text as distance zero and near-duplicate', () => {
    expect(hammingDistance64(simhash64(baseText), simhash64(baseText))).toBe(0);
    expect(simhashNearDuplicate(baseText, baseText)).toEqual({
      hammingDistance: 0,
      nearDuplicate: true,
    });
  });

  it('ignores case, punctuation, and whitespace differences', () => {
    const styled =
      '  ' + baseText.toUpperCase().replaceAll(' ', ',   ') + '!!\n';
    expect(simhashNearDuplicate(baseText, styled)).toEqual({
      hammingDistance: 0,
      nearDuplicate: true,
    });
  });

  it('keeps a small word edit within the cutoff', () => {
    const result = simhashNearDuplicate(baseText, editedText);
    expect(result.hammingDistance).toBeLessThanOrEqual(
      simhash.maxHammingDistance,
    );
    expect(result.nearDuplicate).toBe(true);
  });

  it('keeps unrelated text beyond the cutoff', () => {
    const result = simhashNearDuplicate(baseText, unrelatedText);
    expect(result.hammingDistance).toBeGreaterThan(simhash.maxHammingDistance);
    expect(result.nearDuplicate).toBe(false);
  });

  it('uses the configured cutoff and accepts either text or shingles', () => {
    expect(simhash.bits).toBe(64);
    const distance = hammingDistance64(
      simhash64(baseText),
      simhash64(editedText),
    );
    expect(distance).toBeLessThanOrEqual(simhash.bits);
    expect(simhashNearDuplicate(baseText, wordShingles(editedText))).toEqual({
      hammingDistance: distance,
      nearDuplicate: distance <= simhash.maxHammingDistance,
    });
  });

  it('does not call empty input a near-duplicate', () => {
    expect(simhashNearDuplicate('', '')).toEqual({
      hammingDistance: 0,
      nearDuplicate: false,
    });
    expect(
      simhashNearDuplicate(new Set<string>(), baseText).nearDuplicate,
    ).toBe(false);
  });
});
