/**
 * Initial grouping estimates. They are constants rather than per-kind settings,
 * and calibration against labeled fixtures may change these values. The
 * invariants (LSH layout, probability ranges) are pinned by the matching spec.
 */
export const GROUPING_CONSTANTS = {
  // Scope for story_match evidence; bump when matcher inputs or logic change.
  version: 'v4',
  text: {
    shingleSize: 5,
    minhash: {
      signatureLength: 128,
      bands: 32,
      rows: 4,
      candidateJaccardThreshold: 0.45,
      verifyJaccardThreshold: 0.68,
    },
    simhash: {
      bits: 64,
      maxHammingDistance: 12,
    },
  },
  image: {
    perceptualHashBits: 64,
    perceptualHashMaxHammingDistance: 10,
    ocrMinChars: 20,
    ocrMinWords: 3,
    ocrJaccardThreshold: 0.6,
    featureRatioTest: 0.75,
    featureMinInliers: 12,
    featureReprojectionThresholdPx: 3,
    galleryOverlapThreshold: 0.6,
  },
} as const;
