import { GROUPING_CONSTANTS } from './constants';

describe('grouping constants', () => {
  const { text, image } = GROUPING_CONSTANTS;

  it('keeps the LSH signature length equal to bands times rows', () => {
    expect(text.minhash.signatureLength).toBe(
      text.minhash.bands * text.minhash.rows,
    );
  });

  it('keeps candidate retrieval no stricter than full verification', () => {
    expect(text.minhash.candidateJaccardThreshold).toBeLessThan(
      text.minhash.verifyJaccardThreshold,
    );
  });

  it.each([
    ['candidate Jaccard', text.minhash.candidateJaccardThreshold],
    ['verified Jaccard', text.minhash.verifyJaccardThreshold],
    ['OCR Jaccard', image.ocrJaccardThreshold],
    ['gallery overlap', image.galleryOverlapThreshold],
    ['feature ratio test', image.featureRatioTest],
  ])('keeps the %s threshold strictly between zero and one', (_name, value) => {
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThan(1);
  });

  it('keeps the SimHash cutoff inside its bit width', () => {
    expect(text.simhash.maxHammingDistance).toBeGreaterThanOrEqual(0);
    expect(text.simhash.maxHammingDistance).toBeLessThanOrEqual(
      text.simhash.bits,
    );
  });

  it('pins the calibrated local-feature ratio and inlier thresholds', () => {
    expect(GROUPING_CONSTANTS.version).toBe('v4');
    expect(image.featureRatioTest).toBe(0.75);
    expect(image.featureMinInliers).toBe(12);
    expect(image.featureReprojectionThresholdPx).toBeGreaterThan(0);
    expect(Number.isFinite(image.featureReprojectionThresholdPx)).toBe(true);
  });

  it('keeps the perceptual-hash cutoff inside its bit width', () => {
    expect(image.perceptualHashMaxHammingDistance).toBeGreaterThan(0);
    expect(image.perceptualHashMaxHammingDistance).toBeLessThanOrEqual(
      image.perceptualHashBits,
    );
  });

  it('uses positive whole counts for shingle, LSH and feature settings', () => {
    expect(Number.isInteger(text.shingleSize)).toBe(true);
    expect(text.shingleSize).toBeGreaterThan(0);
    expect(Number.isInteger(text.minhash.bands)).toBe(true);
    expect(Number.isInteger(text.minhash.rows)).toBe(true);
    expect(text.minhash.bands).toBeGreaterThan(0);
    expect(text.minhash.rows).toBeGreaterThan(0);
    expect(Number.isInteger(image.ocrMinChars)).toBe(true);
    expect(image.ocrMinChars).toBeGreaterThan(0);
    expect(Number.isInteger(image.ocrMinWords)).toBe(true);
    expect(image.ocrMinWords).toBeGreaterThan(0);
    expect(Number.isInteger(image.featureMinInliers)).toBe(true);
    expect(image.featureMinInliers).toBeGreaterThan(0);
  });
});
