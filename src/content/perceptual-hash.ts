import * as jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { detectImageFormat } from './image-dimensions';

export const PERCEPTUAL_HASH_ALGORITHM = 'dhash64-v1';
export const PERCEPTUAL_HASH_BITS = 64;
export const PERCEPTUAL_HASH_HEX_LENGTH = 16;

const HASH_PATTERN = new RegExp(
  `^${PERCEPTUAL_HASH_ALGORITHM}:[0-9a-f]{${PERCEPTUAL_HASH_HEX_LENGTH}}$`,
);
const MAX_DECODE_PIXELS = 16_000_000;
const SAMPLE_WIDTH = 9;
const SAMPLE_HEIGHT = 8;
const POPCOUNT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

interface DecodedRaster {
  width: number;
  height: number;
  /** RGBA pixels, four 8-bit channels per pixel. */
  data: Uint8Array;
}

function decodeRaster(bytes: Buffer): DecodedRaster | null {
  const format = detectImageFormat(bytes);
  if (!format) return null;
  if (format.mime !== 'image/png' && format.mime !== 'image/jpeg') return null;
  if (
    format.width !== null &&
    format.height !== null &&
    (format.width <= 0 ||
      format.height <= 0 ||
      format.width * format.height > MAX_DECODE_PIXELS)
  ) {
    return null;
  }
  if (format.mime === 'image/png') {
    const decoded = PNG.sync.read(bytes);
    if (
      decoded.width <= 0 ||
      decoded.height <= 0 ||
      decoded.width * decoded.height > MAX_DECODE_PIXELS
    ) {
      return null;
    }
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  const decoded = jpeg.decode(bytes, {
    formatAsRGBA: true,
    maxResolutionInMP: MAX_DECODE_PIXELS / 1_000_000,
    maxMemoryUsageInMB: 256,
  });
  if (
    decoded.width <= 0 ||
    decoded.height <= 0 ||
    decoded.width * decoded.height > MAX_DECODE_PIXELS
  ) {
    return null;
  }
  return { width: decoded.width, height: decoded.height, data: decoded.data };
}

/**
 * Difference hash (dHash) of the area-averaged 9x8 luma field: each of the 64
 * bits compares one pixel with its right neighbour. Box-filtered luma tolerates
 * recompression, resizing and small border crops; alpha is composited over
 * white first. The prefix is part of the stored value so a later algorithm
 * change cannot be compared against earlier fingerprints.
 */
function differenceHash(raster: DecodedRaster): string {
  const { width, height, data } = raster;
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = data[offset + 3];
      const inverse = 255 - alpha;
      const red = (data[offset] * alpha + 255 * inverse) / 255;
      const green = (data[offset + 1] * alpha + 255 * inverse) / 255;
      const blue = (data[offset + 2] * alpha + 255 * inverse) / 255;
      rowSum += 0.299 * red + 0.587 * green + 0.114 * blue;
      integral[(y + 1) * stride + x + 1] =
        integral[y * stride + x + 1] + rowSum;
    }
  }

  const sample = new Float64Array(SAMPLE_WIDTH * SAMPLE_HEIGHT);
  const areaAt = (x: number, y: number): number => {
    if (x >= width) {
      return integral[Math.min(Math.trunc(y), height) * stride + width];
    }
    if (y >= height) {
      return integral[height * stride + Math.trunc(x)];
    }
    const left = Math.trunc(x);
    const top = Math.trunc(y);
    const fx = x - left;
    const fy = y - top;
    const topLeft = integral[top * stride + left];
    const topRight = integral[top * stride + left + 1];
    const bottomLeft = integral[(top + 1) * stride + left];
    const bottomRight = integral[(top + 1) * stride + left + 1];
    return (
      (topLeft * (1 - fx) + topRight * fx) * (1 - fy) +
      (bottomLeft * (1 - fx) + bottomRight * fx) * fy
    );
  };
  for (let row = 0; row < SAMPLE_HEIGHT; row += 1) {
    const y0 = (row * height) / SAMPLE_HEIGHT;
    const y1 = ((row + 1) * height) / SAMPLE_HEIGHT;
    for (let column = 0; column < SAMPLE_WIDTH; column += 1) {
      const x0 = (column * width) / SAMPLE_WIDTH;
      const x1 = ((column + 1) * width) / SAMPLE_WIDTH;
      const total =
        areaAt(x1, y1) - areaAt(x0, y1) - areaAt(x1, y0) + areaAt(x0, y0);
      sample[row * SAMPLE_WIDTH + column] = total / ((x1 - x0) * (y1 - y0));
    }
  }

  let hex = '';
  for (let row = 0; row < SAMPLE_HEIGHT; row += 1) {
    for (let group = 0; group < (SAMPLE_WIDTH - 1) / 4; group += 1) {
      let nibble = 0;
      for (let bit = 0; bit < 4; bit += 1) {
        const column = group * 4 + bit;
        const left = sample[row * SAMPLE_WIDTH + column];
        const right = sample[row * SAMPLE_WIDTH + column + 1];
        nibble = (nibble << 1) | (left > right ? 1 : 0);
      }
      hex += nibble.toString(16);
    }
  }
  return `${PERCEPTUAL_HASH_ALGORITHM}:${hex}`;
}

/**
 * Fingerprints the stored raster bytes. PNG and JPEG are decoded; unsupported
 * formats, corrupt or oversized objects, and any decoder failure return null
 * so a bad stored object never blocks capture or invents evidence.
 */
export function computePerceptualHash(bytes: Buffer): string | null {
  try {
    const raster = decodeRaster(bytes);
    return raster === null ? null : differenceHash(raster);
  } catch {
    return null;
  }
}

export function isValidPerceptualHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

/** Hamming distance of two valid fingerprints, or null when either is absent/invalid. */
export function perceptualHashHammingDistance(
  left: unknown,
  right: unknown,
): number | null {
  if (!isValidPerceptualHash(left) || !isValidPerceptualHash(right))
    return null;
  const leftHex = left.slice(PERCEPTUAL_HASH_ALGORITHM.length + 1);
  const rightHex = right.slice(PERCEPTUAL_HASH_ALGORITHM.length + 1);
  let distance = 0;
  for (let index = 0; index < PERCEPTUAL_HASH_HEX_LENGTH; index += 1) {
    distance +=
      POPCOUNT[parseInt(leftHex[index], 16) ^ parseInt(rightHex[index], 16)];
  }
  return distance;
}
