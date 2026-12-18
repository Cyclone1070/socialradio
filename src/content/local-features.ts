import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import cvImport from '@techstark/opencv-js';
import { detectImageFormat } from './image-dimensions';

export const LOCAL_FEATURE_ALGORITHM = 'orb256-v1';
export const LOCAL_FEATURE_DESCRIPTOR_BYTES = 32;
export const LOCAL_FEATURE_MAX_FEATURES = 500;
export const LOCAL_FEATURE_MAX_PIXELS = 8_000_000;
export const LOCAL_FEATURE_MAX_INPUT_BYTES = 4_000_000;
export const LOCAL_FEATURES_MAX_PAYLOAD_CHARS = 65_536;
export const LOCAL_FEATURE_INIT_TIMEOUT_MS = 5_000;

const PREFIX = `${LOCAL_FEATURE_ALGORITHM}:`;
const PAYLOAD_KEYS = ['width', 'height', 'keypoints', 'descriptors'] as const;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const ORB_PARAMETERS = {
  scaleFactor: 1.2,
  levels: 8,
  edgeThreshold: 31,
  firstLevel: 0,
  wtaK: 2,
  patchSize: 31,
  fastThreshold: 20,
} as const;

export type LocalFeatureKeypoint = readonly [x: number, y: number];

/** Parsed derived features: pixel keypoints plus row-major 32-byte ORB descriptors. */
export interface LocalFeatureSet {
  width: number;
  height: number;
  keypoints: readonly LocalFeatureKeypoint[];
  descriptors: Uint8Array;
}

export interface LocalFeatureExtractionOptions {
  /** Upper bound for waiting on one-time OpenCV.js WASM initialization. */
  timeoutMs?: number;
}

interface DecodedRaster {
  width: number;
  height: number;
  data: Uint8Array;
}

interface CvMat {
  rows: number;
  cols: number;
  data: Uint8Array;
  delete(): void;
}

interface CvKeyPoint {
  pt: { x: number; y: number };
  response: number;
}

interface CvKeyPointVector {
  size(): number;
  get(index: number): CvKeyPoint;
  delete(): void;
}

interface CvOrb {
  detectAndCompute(
    image: CvMat,
    mask: CvMat,
    keypoints: CvKeyPointVector,
    descriptors: CvMat,
  ): void;
  delete(): void;
}

interface CvModule {
  Mat: new (rows?: number, cols?: number, type?: number) => CvMat;
  ORB: new (
    nfeatures: number,
    scaleFactor: number,
    nlevels: number,
    edgeThreshold: number,
    firstLevel: number,
    wtaK: number,
    scoreType: number,
    patchSize: number,
    fastThreshold: number,
  ) => CvOrb;
  KeyPointVector: new () => CvKeyPointVector;
  cvtColor(src: CvMat, dst: CvMat, code: number): void;
  CV_8UC4: number;
  COLOR_RGBA2GRAY: number;
  ORB_HARRIS_SCORE: number;
}

let openCvPromise: Promise<CvModule> | null = null;

function loadOpenCv(): Promise<CvModule> {
  if (openCvPromise === null) {
    const runtime: unknown = cvImport;
    const loaded =
      runtime !== null &&
      typeof runtime === 'object' &&
      typeof (runtime as { then?: unknown }).then === 'function'
        ? (runtime as Promise<unknown>)
        : Promise.resolve(runtime);
    openCvPromise = loaded
      .then((resolved) => {
        const cv = resolved as CvModule;
        if (
          !cv ||
          typeof cv.Mat !== 'function' ||
          typeof cv.ORB !== 'function' ||
          typeof cv.KeyPointVector !== 'function'
        ) {
          throw new Error('OpenCV.js module did not initialize');
        }
        return cv;
      })
      .catch((error: unknown) => {
        openCvPromise = null;
        throw error;
      });
  }
  return openCvPromise;
}

/** Waits at most timeoutMs for one-time WASM initialization; never rejects. */
function readyOpenCv(timeoutMs: number): Promise<CvModule | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: CvModule | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    loadOpenCv().then(
      (cv) => finish(cv),
      () => finish(null),
    );
  });
}

function decodeRaster(bytes: Buffer): DecodedRaster | null {
  try {
    const format = detectImageFormat(bytes);
    if (!format) return null;
    if (format.mime !== 'image/png' && format.mime !== 'image/jpeg') {
      return null;
    }
    if (
      format.width === null ||
      format.height === null ||
      format.width <= 0 ||
      format.height <= 0 ||
      format.width * format.height > LOCAL_FEATURE_MAX_PIXELS
    ) {
      return null;
    }
    if (format.mime === 'image/png') {
      const decoded = PNG.sync.read(bytes);
      if (
        decoded.width <= 0 ||
        decoded.height <= 0 ||
        decoded.width * decoded.height > LOCAL_FEATURE_MAX_PIXELS
      ) {
        return null;
      }
      return {
        width: decoded.width,
        height: decoded.height,
        data: decoded.data,
      };
    }
    const decoded = jpeg.decode(bytes, {
      formatAsRGBA: true,
      useTArray: true,
      maxResolutionInMP: LOCAL_FEATURE_MAX_PIXELS / 1_000_000,
      maxMemoryUsageInMB: 256,
    });
    if (
      decoded.width <= 0 ||
      decoded.height <= 0 ||
      decoded.width * decoded.height > LOCAL_FEATURE_MAX_PIXELS
    ) {
      return null;
    }
    return {
      width: decoded.width,
      height: decoded.height,
      data: decoded.data,
    };
  } catch {
    return null;
  }
}

function normalizeCoordinate(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function compareDescriptors(left: Uint8Array, right: Uint8Array): number {
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
}

interface CandidateKeypoint {
  x: number;
  y: number;
  response: number;
  descriptor: Uint8Array;
}

/**
 * Extracts bounded ORB keypoints/descriptors from stored PNG/JPEG bytes.
 * Unsupported formats (GIF/WebP), corrupt or oversized inputs, missing WASM
 * initialization and extraction failures all resolve to null and never reject.
 */
export async function extractLocalFeatures(
  bytes: Buffer,
  options: LocalFeatureExtractionOptions = {},
): Promise<LocalFeatureSet | null> {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length === 0 ||
      bytes.length > LOCAL_FEATURE_MAX_INPUT_BYTES
    ) {
      return null;
    }
    const raster = decodeRaster(bytes);
    if (raster === null) return null;
    const timeoutMs =
      typeof options.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? options.timeoutMs
        : LOCAL_FEATURE_INIT_TIMEOUT_MS;
    const cv = await readyOpenCv(timeoutMs);
    if (cv === null) return null;

    let src: CvMat | null = null;
    let gray: CvMat | null = null;
    let mask: CvMat | null = null;
    let keypoints: CvKeyPointVector | null = null;
    let descriptors: CvMat | null = null;
    let orb: CvOrb | null = null;
    try {
      src = new cv.Mat(raster.height, raster.width, cv.CV_8UC4);
    } catch {
      return null;
    }
    try {
      src.data.set(raster.data);
      gray = new cv.Mat();
      mask = new cv.Mat();
      keypoints = new cv.KeyPointVector();
      descriptors = new cv.Mat();
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      orb = new cv.ORB(
        LOCAL_FEATURE_MAX_FEATURES,
        ORB_PARAMETERS.scaleFactor,
        ORB_PARAMETERS.levels,
        ORB_PARAMETERS.edgeThreshold,
        ORB_PARAMETERS.firstLevel,
        ORB_PARAMETERS.wtaK,
        cv.ORB_HARRIS_SCORE,
        ORB_PARAMETERS.patchSize,
        ORB_PARAMETERS.fastThreshold,
      );
      orb.detectAndCompute(gray, mask, keypoints, descriptors);
      const count = keypoints.size();
      if (
        count <= 0 ||
        descriptors.rows !== count ||
        descriptors.cols !== LOCAL_FEATURE_DESCRIPTOR_BYTES
      ) {
        return null;
      }
      const candidates: CandidateKeypoint[] = [];
      for (let index = 0; index < count; index += 1) {
        const keypoint = keypoints.get(index);
        const x = normalizeCoordinate(keypoint.pt.x);
        const y = normalizeCoordinate(keypoint.pt.y);
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          x < 0 ||
          y < 0 ||
          x > raster.width ||
          y > raster.height
        ) {
          continue;
        }
        const response = Number.isFinite(keypoint.response)
          ? keypoint.response
          : 0;
        const start = index * LOCAL_FEATURE_DESCRIPTOR_BYTES;
        candidates.push({
          x,
          y,
          response,
          descriptor: descriptors.data.slice(
            start,
            start + LOCAL_FEATURE_DESCRIPTOR_BYTES,
          ),
        });
      }
      if (candidates.length === 0) return null;
      candidates.sort(
        (left, right) =>
          right.response - left.response ||
          left.y - right.y ||
          left.x - right.x ||
          compareDescriptors(left.descriptor, right.descriptor),
      );
      const selected = candidates.slice(0, LOCAL_FEATURE_MAX_FEATURES);
      selected.sort(
        (left, right) =>
          left.y - right.y ||
          left.x - right.x ||
          compareDescriptors(left.descriptor, right.descriptor),
      );
      const flat = new Uint8Array(
        selected.length * LOCAL_FEATURE_DESCRIPTOR_BYTES,
      );
      selected.forEach((candidate, index) => {
        flat.set(candidate.descriptor, index * LOCAL_FEATURE_DESCRIPTOR_BYTES);
      });
      return {
        width: raster.width,
        height: raster.height,
        keypoints: selected.map(
          (candidate) => [candidate.x, candidate.y] as LocalFeatureKeypoint,
        ),
        descriptors: flat,
      };
    } catch {
      return null;
    } finally {
      for (const resource of [orb, descriptors, keypoints, mask, gray, src]) {
        try {
          resource?.delete();
        } catch {
          // Cleanup is best effort after a failed extraction.
        }
      }
    }
  } catch {
    return null;
  }
}

function parsedKeypointValid(
  value: unknown,
  width: number,
  height: number,
): value is [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [x, y] = value as unknown[];
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= 0 &&
    y >= 0 &&
    x <= width &&
    y <= height
  );
}

function parsePayload(raw: string): LocalFeatureSet | null {
  if (raw.length === 0 || raw.length > LOCAL_FEATURES_MAX_PAYLOAD_CHARS) {
    return null;
  }
  if (!raw.startsWith(PREFIX)) return null;
  const json = raw.slice(PREFIX.length);
  if (json.length === 0 || json.length > LOCAL_FEATURES_MAX_PAYLOAD_CHARS) {
    return null;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(json) as unknown;
  } catch {
    return null;
  }
  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    Array.isArray(decoded)
  ) {
    return null;
  }
  const record = decoded as Record<string, unknown>;
  const keys = Object.keys(record);
  if (
    keys.length !== PAYLOAD_KEYS.length ||
    !PAYLOAD_KEYS.every((key) =>
      Object.prototype.hasOwnProperty.call(record, key),
    )
  ) {
    return null;
  }
  const { width, height, keypoints, descriptors } = record;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height > LOCAL_FEATURE_MAX_PIXELS
  ) {
    return null;
  }
  if (
    !Array.isArray(keypoints) ||
    keypoints.length === 0 ||
    keypoints.length > LOCAL_FEATURE_MAX_FEATURES
  ) {
    return null;
  }
  const parsedKeypoints: LocalFeatureKeypoint[] = [];
  for (const keypoint of keypoints) {
    if (!parsedKeypointValid(keypoint, width, height)) return null;
    parsedKeypoints.push([keypoint[0], keypoint[1]]);
  }
  if (
    typeof descriptors !== 'string' ||
    descriptors.length === 0 ||
    descriptors.length % 4 !== 0 ||
    !BASE64_PATTERN.test(descriptors)
  ) {
    return null;
  }
  const bytes = Buffer.from(descriptors, 'base64');
  if (
    bytes.length !==
    parsedKeypoints.length * LOCAL_FEATURE_DESCRIPTOR_BYTES
  ) {
    return null;
  }
  return {
    width,
    height,
    keypoints: parsedKeypoints,
    descriptors: new Uint8Array(bytes),
  };
}

/**
 * Parses a versioned payload (`orb256-v1:<json>`). Missing fields, other
 * algorithms/versions, malformed base64, wrong descriptor byte counts,
 * out-of-bounds coordinates or oversized payloads return null.
 */
export function parseLocalFeatures(value: unknown): LocalFeatureSet | null {
  if (typeof value !== 'string') return null;
  if (value.length > LOCAL_FEATURES_MAX_PAYLOAD_CHARS) return null;
  return parsePayload(value.trim());
}

export function isValidLocalFeatures(value: unknown): value is string {
  return parseLocalFeatures(value) !== null;
}

/**
 * Canonical serialization: keypoints are ordered by (y, x, descriptor bytes)
 * and coordinates are rounded to two decimals, so stable ORB output persists
 * identical payloads across runs. Derived descriptors only; no pixels stored.
 */
export function serializeLocalFeatures(features: LocalFeatureSet): string {
  const count = features.keypoints.length;
  if (
    !Number.isInteger(features.width) ||
    !Number.isInteger(features.height) ||
    features.width <= 0 ||
    features.height <= 0 ||
    features.width * features.height > LOCAL_FEATURE_MAX_PIXELS ||
    count <= 0 ||
    count > LOCAL_FEATURE_MAX_FEATURES ||
    features.descriptors.length !== count * LOCAL_FEATURE_DESCRIPTOR_BYTES
  ) {
    throw new Error('Local feature set is invalid');
  }
  const entries = features.keypoints.map((keypoint, index) => {
    const x = normalizeCoordinate(keypoint[0]);
    const y = normalizeCoordinate(keypoint[1]);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x > features.width ||
      y > features.height
    ) {
      throw new Error('Local feature keypoint is invalid');
    }
    return {
      x,
      y,
      descriptor: features.descriptors.slice(
        index * LOCAL_FEATURE_DESCRIPTOR_BYTES,
        (index + 1) * LOCAL_FEATURE_DESCRIPTOR_BYTES,
      ),
    };
  });
  entries.sort(
    (left, right) =>
      left.y - right.y ||
      left.x - right.x ||
      compareDescriptors(left.descriptor, right.descriptor),
  );
  const flat = new Uint8Array(count * LOCAL_FEATURE_DESCRIPTOR_BYTES);
  entries.forEach((entry, index) => {
    flat.set(entry.descriptor, index * LOCAL_FEATURE_DESCRIPTOR_BYTES);
  });
  const payload = {
    width: features.width,
    height: features.height,
    keypoints: entries.map((entry) => [entry.x, entry.y]),
    descriptors: Buffer.from(flat).toString('base64'),
  };
  const serialized = `${PREFIX}${JSON.stringify(payload)}`;
  if (serialized.length > LOCAL_FEATURES_MAX_PAYLOAD_CHARS) {
    throw new Error('Local feature payload exceeds the size limit');
  }
  return serialized;
}

/** Extracts and serializes derived local features; any failure returns null. */
export async function computeLocalFeatures(
  bytes: Buffer,
  options: LocalFeatureExtractionOptions = {},
): Promise<string | null> {
  try {
    const features = await extractLocalFeatures(bytes, options);
    if (features === null) return null;
    const serialized = serializeLocalFeatures(features);
    return serialized.length <= LOCAL_FEATURES_MAX_PAYLOAD_CHARS
      ? serialized
      : null;
  } catch {
    return null;
  }
}
