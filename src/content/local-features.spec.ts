import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  computeLocalFeatures,
  extractLocalFeatures,
  isValidLocalFeatures,
  LOCAL_FEATURE_ALGORITHM,
  LOCAL_FEATURE_DESCRIPTOR_BYTES,
  LOCAL_FEATURE_MAX_FEATURES,
  LOCAL_FEATURE_MAX_INPUT_BYTES,
  LOCAL_FEATURE_MAX_PIXELS,
  LOCAL_FEATURES_MAX_PAYLOAD_CHARS,
  parseLocalFeatures,
  serializeLocalFeatures,
  type LocalFeatureSet,
} from './local-features';

function localFixture(name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', 'local-features', name));
}

function otherFixture(group: string, name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', group, name));
}

function raw(payload: unknown): string {
  return `${LOCAL_FEATURE_ALGORITHM}:${JSON.stringify(payload)}`;
}

function smallSet(): LocalFeatureSet {
  const descriptors = new Uint8Array(LOCAL_FEATURE_DESCRIPTOR_BYTES * 2);
  descriptors.fill(0x5a, 0, 32);
  descriptors.fill(0xa5, 32, 64);
  return {
    width: 120,
    height: 90,
    keypoints: [
      [40.5, 20.25],
      [10, 30],
    ],
    descriptors,
  };
}

function oversizedPngHeader(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

describe('local feature extraction', () => {
  it('extracts bounded ORB descriptors from real PNG and JPEG bytes', async () => {
    const png = await extractLocalFeatures(localFixture('scene.png'));
    expect(png).not.toBeNull();
    expect(png?.width).toBe(800);
    expect(png?.height).toBe(600);
    expect(png?.keypoints.length).toBeGreaterThanOrEqual(12);
    expect(png?.keypoints.length).toBeLessThanOrEqual(
      LOCAL_FEATURE_MAX_FEATURES,
    );
    expect(png?.descriptors).toBeInstanceOf(Uint8Array);
    expect(png?.descriptors.length).toBe(
      (png?.keypoints.length ?? 0) * LOCAL_FEATURE_DESCRIPTOR_BYTES,
    );

    const jpeg = await extractLocalFeatures(
      localFixture('scene-cropped-rotated.jpg'),
    );
    expect(jpeg).not.toBeNull();
    expect(jpeg?.width).toBe(530);
    expect(jpeg?.height).toBe(458);
    expect(jpeg?.keypoints.length).toBeGreaterThanOrEqual(12);
    expect(jpeg?.keypoints.length).toBeLessThanOrEqual(
      LOCAL_FEATURE_MAX_FEATURES,
    );
    expect(jpeg?.descriptors.length).toBe(
      (jpeg?.keypoints.length ?? 0) * LOCAL_FEATURE_DESCRIPTOR_BYTES,
    );
  });

  it('serializes deterministically with canonical keypoint ordering and bounded payload', async () => {
    const bytes = localFixture('scene.png');
    const first = await computeLocalFeatures(bytes);
    const second = await computeLocalFeatures(bytes);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(first?.startsWith(`${LOCAL_FEATURE_ALGORITHM}:`)).toBe(true);
    expect(first?.length ?? 0).toBeLessThanOrEqual(
      LOCAL_FEATURES_MAX_PAYLOAD_CHARS,
    );

    const parsed = parseLocalFeatures(first);
    expect(parsed).not.toBeNull();
    const parsedSet = parsed as LocalFeatureSet;
    expect(parsedSet.keypoints.length).toBeLessThanOrEqual(
      LOCAL_FEATURE_MAX_FEATURES,
    );
    for (let index = 1; index < parsedSet.keypoints.length; index += 1) {
      const [prevX, prevY] = parsedSet.keypoints[index - 1];
      const [x, y] = parsedSet.keypoints[index];
      expect(prevY < y || (prevY === y && prevX <= x)).toBe(true);
    }
    expect(serializeLocalFeatures(parsedSet)).toBe(first);
    expect(first).toBe(serializeLocalFeatures(parsedSet));
  });

  it('returns null safely for unsupported, blank, low-texture, corrupt or oversized inputs', async () => {
    const unsupported = [
      otherFixture('perceptual-hash', 'unsupported.gif'),
      otherFixture('perceptual-hash', 'unsupported.webp'),
      otherFixture('ocr', 'blank.png'),
      localFixture('low-texture.png'),
      Buffer.alloc(0),
      Buffer.from('<html>not an image</html>'),
      localFixture('scene.png').subarray(0, 200),
      oversizedPngHeader(4000, 3000),
      Buffer.concat([
        localFixture('scene.png').subarray(0, 8),
        Buffer.alloc(LOCAL_FEATURE_MAX_INPUT_BYTES),
      ]),
    ];
    for (const bytes of unsupported) {
      await expect(extractLocalFeatures(bytes)).resolves.toBeNull();
      await expect(computeLocalFeatures(bytes)).resolves.toBeNull();
    }
    expect(LOCAL_FEATURE_MAX_PIXELS).toBe(8_000_000);
    expect(LOCAL_FEATURE_MAX_INPUT_BYTES).toBe(4_000_000);
  });

  it('serializes and parses valid feature sets while rejecting malformed, short and legacy payloads', () => {
    const set = smallSet();
    const serialized = serializeLocalFeatures(set);
    const parsed = parseLocalFeatures(serialized);
    expect(parsed).not.toBeNull();
    expect(parsed?.width).toBe(120);
    expect(parsed?.height).toBe(90);
    expect(parsed?.keypoints).toEqual([
      [40.5, 20.25],
      [10, 30],
    ]);
    expect(Array.from(parsed?.descriptors ?? [])).toEqual(
      Array.from(set.descriptors.subarray(0, 32)).concat(
        Array.from(set.descriptors.subarray(32, 64)),
      ),
    );
    expect(isValidLocalFeatures(serialized)).toBe(true);

    const validPayload = {
      width: 120,
      height: 90,
      keypoints: [
        [10, 30],
        [40.5, 20.25],
      ],
      descriptors: Buffer.from(set.descriptors).toString('base64'),
    };
    const shortDescriptors = Buffer.from(
      set.descriptors.subarray(0, 32),
    ).toString('base64');
    const invalid: unknown[] = [
      null,
      undefined,
      123,
      '',
      '   ',
      'dhash64-v1:707373ba98f17124',
      `${LOCAL_FEATURE_ALGORITHM}:`,
      `${LOCAL_FEATURE_ALGORITHM}:not-json`,
      JSON.stringify(validPayload),
      raw({ ...validPayload, descriptors: shortDescriptors }),
      raw({ ...validPayload, descriptors: '!!!!' }),
      raw({ ...validPayload, descriptors: `${validPayload.descriptors}!` }),
      raw({ ...validPayload, keypoints: [] }),
      raw({ ...validPayload, keypoints: [[1, 2]] }),
      raw({
        ...validPayload,
        keypoints: [
          [500, 2],
          [10, 30],
        ],
      }),
      raw({
        ...validPayload,
        keypoints: [
          [-1, 2],
          [10, 30],
        ],
      }),
      raw({
        ...validPayload,
        keypoints: [
          ['10', '30'],
          [10, 30],
        ],
      }),
      raw({ ...validPayload, width: 0 }),
      raw({ ...validPayload, height: -3 }),
      raw({ ...validPayload, width: 5000, height: 2000 }),
      raw({ ...validPayload, descriptors: undefined }),
      raw({ ...validPayload, keypoints: undefined }),
      raw({ ...validPayload, algorithm: 'orb256-v0' }),
      raw({
        ...validPayload,
        keypoints: Array.from(
          { length: LOCAL_FEATURE_MAX_FEATURES + 1 },
          () => [1, 2],
        ),
        descriptors: Buffer.alloc(
          (LOCAL_FEATURE_MAX_FEATURES + 1) * LOCAL_FEATURE_DESCRIPTOR_BYTES,
        ).toString('base64'),
      }),
      `${LOCAL_FEATURE_ALGORITHM}:${'x'.repeat(LOCAL_FEATURES_MAX_PAYLOAD_CHARS)}`,
    ];
    for (const value of invalid) {
      expect(parseLocalFeatures(value)).toBeNull();
      expect(isValidLocalFeatures(value)).toBe(false);
    }
  });

  it('resolves null when OpenCV.js initialization stalls or the module is invalid', async () => {
    const blank = otherFixture('ocr', 'blank.png');
    await jest.isolateModulesAsync(async () => {
      jest.doMock('@techstark/opencv-js', () => new Promise(() => undefined));
      const isolated =
        jest.requireActual<typeof import('./local-features')>(
          './local-features',
        );
      const started = Date.now();
      await expect(
        isolated.extractLocalFeatures(blank, { timeoutMs: 25 }),
      ).resolves.toBeNull();
      await expect(
        isolated.computeLocalFeatures(blank, { timeoutMs: 25 }),
      ).resolves.toBeNull();
      expect(Date.now() - started).toBeLessThan(2_000);
    });
    jest.dontMock('@techstark/opencv-js');
    await jest.isolateModulesAsync(async () => {
      jest.doMock('@techstark/opencv-js', () => ({}));
      const isolated =
        jest.requireActual<typeof import('./local-features')>(
          './local-features',
        );
      await expect(isolated.extractLocalFeatures(blank)).resolves.toBeNull();
      await expect(isolated.computeLocalFeatures(blank)).resolves.toBeNull();
    });
    jest.dontMock('@techstark/opencv-js');
  });
});
