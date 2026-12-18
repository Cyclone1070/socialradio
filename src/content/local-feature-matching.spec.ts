import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  extractLocalFeatures,
  type LocalFeatureKeypoint,
  type LocalFeatureSet,
} from './local-features';
import {
  candidateLocalFeatureMatches,
  matchLocalFeatureSets,
  ratioTestNearest,
  verifySimilarityInliers,
} from './local-feature-matching';
import { GROUPING_CONSTANTS } from '../story/grouping/constants';

const OPTIONS = {
  ratioTest: GROUPING_CONSTANTS.image.featureRatioTest,
  reprojectionTolerancePx:
    GROUPING_CONSTANTS.image.featureReprojectionThresholdPx,
  minInliers: GROUPING_CONSTANTS.image.featureMinInliers,
};

function localFixture(name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', 'local-features', name));
}

function otherFixture(group: string, name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', group, name));
}

function descriptor(bits: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(32);
  for (const bit of bits) {
    bytes[Math.floor(bit / 8)] |= 1 << (bit % 8);
  }
  return bytes;
}

function concatDescriptors(...descriptors: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(descriptors.length * 32);
  descriptors.forEach((value, index) => bytes.set(value, index * 32));
  return bytes;
}

function setOf(
  keypoints: readonly LocalFeatureKeypoint[],
  descriptors: Uint8Array,
): LocalFeatureSet {
  return { width: 640, height: 480, keypoints, descriptors };
}

function pseudoRandomDescriptor(seed: number): Uint8Array {
  const bytes = new Uint8Array(32);
  let state = (seed * 2654435761) >>> 0;
  for (let index = 0; index < bytes.length; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    bytes[index] = (state >>> 24) & 0xff;
  }
  return bytes;
}

function transformed(
  keypoint: LocalFeatureKeypoint,
  rotationRadians: number,
  scale: number,
  tx: number,
  ty: number,
): LocalFeatureKeypoint {
  const cos = Math.cos(rotationRadians);
  const sin = Math.sin(rotationRadians);
  return [
    Math.round((scale * (cos * keypoint[0] - sin * keypoint[1]) + tx) * 100) /
      100,
    Math.round((scale * (sin * keypoint[0] + cos * keypoint[1]) + ty) * 100) /
      100,
  ];
}

function coherentSets(
  count: number,
  fillers = 0,
): { left: LocalFeatureSet; right: LocalFeatureSet } {
  const leftPoints: LocalFeatureKeypoint[] = [];
  const rightPoints: LocalFeatureKeypoint[] = [];
  const source: Uint8Array[] = [];
  const target: Uint8Array[] = [];
  for (let index = 0; index < count; index += 1) {
    const point: LocalFeatureKeypoint = [
      30 + ((index * 47) % 500),
      20 + ((index * 83) % 350),
    ];
    leftPoints.push(point);
    rightPoints.push(transformed(point, 0.42, 1.15, 33.25, -18.5));
    const desc = pseudoRandomDescriptor(index + 1);
    source.push(desc);
    target.push(desc);
  }
  for (let index = 0; index < fillers; index += 1) {
    target.push(pseudoRandomDescriptor(1000 + index));
    rightPoints.push([50 + ((index * 61) % 520), 40 + ((index * 29) % 380)]);
  }
  return {
    left: setOf(leftPoints, concatDescriptors(...source)),
    right: setOf(rightPoints, concatDescriptors(...target)),
  };
}

describe('local-feature descriptor ratio test', () => {
  it('accepts ratio 0.75 inclusively and rejects just above it', () => {
    const source = setOf([[20, 20]], descriptor([]));
    const accepted = setOf(
      [
        [50, 50],
        [80, 60],
      ],
      concatDescriptors(descriptor([1, 2, 3]), descriptor([1, 2, 3, 4])),
    );
    const rejected = setOf(
      [
        [50, 50],
        [80, 60],
      ],
      concatDescriptors(descriptor([1, 2, 3, 4]), descriptor([1, 2, 3, 4, 5])),
    );
    expect(GROUPING_CONSTANTS.image.featureRatioTest).toBe(0.75);
    expect(ratioTestNearest(source, accepted, 0.75)).toEqual([
      { source: 0, target: 0, ratio: 0.75 },
    ]);
    expect(ratioTestNearest(source, rejected, 0.75)).toEqual([]);
    expect(ratioTestNearest(source, accepted, 0.74)).toEqual([]);
  });

  it('needs two distinct target neighbours and rejects ambiguous duplicates', () => {
    const source = setOf([[0, 0]], descriptor([]));
    const one = setOf([[10, 10]], descriptor([]));
    const duplicates = setOf(
      [
        [10, 10],
        [20, 20],
      ],
      concatDescriptors(descriptor([]), descriptor([])),
    );
    expect(ratioTestNearest(source, one, 0.75)).toEqual([]);
    expect(ratioTestNearest(source, duplicates, 0.75)).toEqual([]);
  });

  it('ratio-tests nearest neighbours from both sides and dedupes candidate pairs', () => {
    const zero = descriptor([]);
    const ones = new Uint8Array(32).fill(0xff);
    const three = descriptor([1, 2, 3]);
    const four = descriptor([1, 2, 3, 4]);
    const left = setOf(
      [
        [10, 10],
        [20, 20],
      ],
      concatDescriptors(zero, ones),
    );
    const right = setOf(
      [
        [30, 30],
        [40, 40],
        [50, 50],
      ],
      concatDescriptors(three, four, ones),
    );
    const forward = ratioTestNearest(left, right, 0.75);
    const backward = ratioTestNearest(right, left, 0.75);
    expect(
      forward.map((match) => [match.source, match.target, match.ratio]),
    ).toEqual([
      [0, 0, 0.75],
      [1, 2, 0],
    ]);
    expect(
      backward.map((match) => [match.source, match.target, match.ratio]),
    ).toEqual([
      [0, 0, 3 / 253],
      [1, 0, 4 / 252],
      [2, 1, 0],
    ]);
    expect(
      candidateLocalFeatureMatches(left, right, 0.75).map((match) => [
        match.left,
        match.right,
      ]),
    ).toEqual([
      [1, 2],
      [0, 0],
      [0, 1],
    ]);
  });

  it('keeps ratio-matched candidates one-to-one and bounded', () => {
    const descriptors = Array.from({ length: 30 }, (_, index) =>
      pseudoRandomDescriptor(index + 3),
    );
    const left = setOf(
      descriptors.map((_, index) => [index * 10, 10] as LocalFeatureKeypoint),
      concatDescriptors(...descriptors),
    );
    const right = setOf(
      descriptors.map((_, index) => [index * 10, 10] as LocalFeatureKeypoint),
      concatDescriptors(...descriptors),
    );
    const candidates = candidateLocalFeatureMatches(left, right, 0.75);
    expect(candidates.length).toBeGreaterThan(0);
    const result = matchLocalFeatureSets(left, right, OPTIONS);
    expect(result?.inliers).toBe(descriptors.length);
    expect(result?.score).toBe(1);
  });
});

describe('local-feature geometric verification', () => {
  const rotation = 0.42;
  const scale = 1.15;
  const leftPoints: LocalFeatureKeypoint[] = [];
  const rightPoints: LocalFeatureKeypoint[] = [];
  for (let index = 0; index < 24; index += 1) {
    const point: LocalFeatureKeypoint = [
      20 + ((index * 43) % 420),
      15 + ((index * 71) % 320),
    ];
    leftPoints.push(point);
    rightPoints.push(transformed(point, rotation, scale, 28.5, -14.75));
  }

  it('counts 12 coherent inliers inclusively and rejects 11 on both sides', () => {
    const twelve = Array.from({ length: 12 }, (_, index) => ({
      left: index,
      right: index,
    }));
    const eleven = twelve.slice(0, 11);
    expect(verifySimilarityInliers(leftPoints, rightPoints, twelve, 2)).toBe(
      12,
    );
    expect(verifySimilarityInliers(rightPoints, leftPoints, twelve, 2)).toBe(
      12,
    );
    expect(verifySimilarityInliers(leftPoints, rightPoints, eleven, 2)).toBe(
      11,
    );
    expect(verifySimilarityInliers(rightPoints, leftPoints, eleven, 2)).toBe(
      11,
    );

    const outliers = Array.from({ length: 6 }, (_, index) => ({
      left: 12 + index,
      right: 12 + ((index + 3) % 12),
    }));
    expect(
      verifySimilarityInliers(
        leftPoints,
        rightPoints,
        [...twelve, ...outliers],
        2,
      ),
    ).toBe(12);
    expect(
      verifySimilarityInliers(
        rightPoints,
        leftPoints,
        twelve.map((match) => ({ left: match.right, right: match.left })),
        2,
      ),
    ).toBe(12);
  });

  it('requires the calibrated 12 inliers end to end in both argument orders', () => {
    const twelve = coherentSets(12);
    expect(matchLocalFeatureSets(twelve.left, twelve.right, OPTIONS)).toEqual(
      expect.objectContaining({ inliers: 12, score: 1 }),
    );
    expect(matchLocalFeatureSets(twelve.right, twelve.left, OPTIONS)).toEqual(
      expect.objectContaining({ inliers: 12, score: 1 }),
    );

    const eleven = coherentSets(11);
    expect(
      matchLocalFeatureSets(eleven.left, eleven.right, OPTIONS),
    ).toBeNull();
    expect(
      matchLocalFeatureSets(eleven.right, eleven.left, OPTIONS),
    ).toBeNull();

    const withOutliers = coherentSets(12, 8);
    expect(
      matchLocalFeatureSets(withOutliers.left, withOutliers.right, OPTIONS),
    ).toEqual(expect.objectContaining({ inliers: 12 }));
  });
});

describe('local-feature matching on real raster fixtures', () => {
  let scene: LocalFeatureSet;
  let rotated: LocalFeatureSet;
  let cropped: LocalFeatureSet;
  let croppedRotated: LocalFeatureSet;
  let unrelated: LocalFeatureSet;
  let lowTexture: LocalFeatureSet | null;
  let blank: LocalFeatureSet | null;
  let noiseA: LocalFeatureSet;
  let noiseB: LocalFeatureSet;

  beforeAll(async () => {
    const required = async (name: string): Promise<LocalFeatureSet> => {
      const value = await extractLocalFeatures(localFixture(name));
      if (value === null)
        throw new Error(`fixture ${name} produced no features`);
      return value;
    };
    scene = await required('scene.png');
    rotated = await required('scene-rotated.png');
    cropped = await required('scene-cropped.jpg');
    croppedRotated = await required('scene-cropped-rotated.jpg');
    unrelated = await required('unrelated.png');
    lowTexture = await extractLocalFeatures(localFixture('low-texture.png'));
    blank = await extractLocalFeatures(otherFixture('ocr', 'blank.png'));
    noiseA = await required('noise-a.png');
    noiseB = await required('noise-b.png');
  });

  it('matches a genuinely rotated copy with geometric verification in both orders', () => {
    const forward = matchLocalFeatureSets(scene, rotated, OPTIONS);
    const backward = matchLocalFeatureSets(rotated, scene, OPTIONS);
    expect(forward).not.toBeNull();
    expect(backward).not.toBeNull();
    expect(forward?.inliers).toBeGreaterThanOrEqual(50);
    expect(backward?.inliers).toBe(forward?.inliers);
    expect(backward?.score).toBe(forward?.score);
    expect(forward?.score).toBeGreaterThan(0);
    expect(forward?.score).toBeLessThanOrEqual(1);
  });

  it('matches heavy crops and cropped rotated copies of the base scene', () => {
    for (const variant of [cropped, croppedRotated]) {
      const forward = matchLocalFeatureSets(scene, variant, OPTIONS);
      const backward = matchLocalFeatureSets(variant, scene, OPTIONS);
      expect(forward).not.toBeNull();
      expect(backward).not.toBeNull();
      expect(forward?.inliers).toBeGreaterThanOrEqual(50);
      expect(backward?.inliers).toBe(forward?.inliers);
      expect(backward?.score).toBe(forward?.score);
    }
  });

  it('matches a cropped image against a rotated crop of the same scene', () => {
    const result = matchLocalFeatureSets(cropped, croppedRotated, OPTIONS);
    expect(result).not.toBeNull();
    expect(result?.inliers).toBeGreaterThanOrEqual(50);
    expect(result?.score).toBeGreaterThan(0);
  });

  it('does not match unrelated scenes or random noise rasters', () => {
    expect(matchLocalFeatureSets(scene, unrelated, OPTIONS)).toBeNull();
    expect(matchLocalFeatureSets(unrelated, scene, OPTIONS)).toBeNull();
    expect(matchLocalFeatureSets(scene, noiseA, OPTIONS)).toBeNull();
    expect(matchLocalFeatureSets(scene, noiseB, OPTIONS)).toBeNull();
    expect(matchLocalFeatureSets(noiseA, noiseB, OPTIONS)).toBeNull();
    expect(matchLocalFeatureSets(noiseB, noiseA, OPTIONS)).toBeNull();
  });

  it('never matches blank or low-texture rasters even against themselves', () => {
    expect(blank).toBeNull();
    expect(lowTexture).toBeNull();
    expect(blank === null && lowTexture === null).toBe(true);
  });

  it('matches an identical decoded feature set with high coverage and bounded candidates', () => {
    const result = matchLocalFeatureSets(scene, scene, OPTIONS);
    expect(result).not.toBeNull();
    expect(result?.inliers).toBeGreaterThanOrEqual(scene.keypoints.length - 8);
    expect(result?.score).toBeGreaterThan(0.95);
    expect(result?.score).toBeLessThanOrEqual(1);
    expect(result?.candidates).toBeLessThanOrEqual(
      Math.min(scene.keypoints.length, scene.keypoints.length),
    );
    expect(GROUPING_CONSTANTS.image.featureMinInliers).toBe(12);
  });

  it('rejects feature sets with too few descriptors to reach the inlier floor', () => {
    const shortLeft = setOf([[10, 10]], pseudoRandomDescriptor(5));
    const shortRight = setOf([[30, 10]], pseudoRandomDescriptor(5));
    expect(matchLocalFeatureSets(shortLeft, shortRight, OPTIONS)).toBeNull();
  });
});
