import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { StorageService } from '../infrastructure/storage/storage.service';
import { SafeFetchError, SafeHttpClient } from './safe-http.client';
import {
  MEDIA_FETCH_TIMEOUT_MS,
  MEDIA_MAX_BYTES,
  PostMediaCaptureService,
} from './post-media-capture.service';
import { computeLocalFeatures, parseLocalFeatures } from './local-features';

jest.setTimeout(30_000); // real OCR fixtures can exceed Jest's 5 s default on CI

function png(width = 10, height = 20): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function fixture(name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', 'perceptual-hash', name));
}

function ocrFixture(name: string): Buffer {
  return readFileSync(join(__dirname, '__fixtures__', 'ocr', name));
}

function ocrConfig(overrides: Record<string, string | null> = {}) {
  const values: Record<string, string> = {
    OCR_TESSDATA_DIR: join(__dirname, '__fixtures__', 'ocr', 'tessdata'),
    OCR_TIMEOUT_MS: '15000',
  };
  return {
    get: (key: string) => (key in overrides ? overrides[key] : values[key]),
  } as unknown as ConfigService;
}

function response(body: Buffer, status = 200) {
  return {
    status,
    headers: { get: () => null },
    body,
    finalUrl: 'https://i.redd.it/a.png',
    redirects: 0,
  };
}

describe('PostMediaCaptureService', () => {
  const http = { get: jest.fn() };
  const storage = {
    exists: jest.fn(),
    write: jest.fn(),
    getPublicUrl: jest.fn(),
  };
  let service: PostMediaCaptureService;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(PinoLogger.prototype, 'warn').mockImplementation(() => {});
    jest.spyOn(PinoLogger.prototype, 'debug').mockImplementation(() => {});
    http.get.mockResolvedValue(response(png()));
    storage.exists.mockResolvedValue(false);
    storage.write.mockResolvedValue(undefined);
    service = new PostMediaCaptureService(
      http as unknown as SafeHttpClient,
      storage as unknown as StorageService,
    );
  });

  it('downloads an image within the safe-fetch envelope and stores it by content hash', async () => {
    const body = png(1080, 720);
    const sha = createHash('sha256').update(body).digest('hex');
    const key = `reddit/images/${sha}.png`;
    http.get.mockResolvedValue(response(body));

    const result = await service.captureImage('https://i.redd.it/a.png', {
      position: 1,
      mediaKind: 'image',
    });

    expect(http.get).toHaveBeenCalledWith('https://i.redd.it/a.png', {
      timeoutMs: MEDIA_FETCH_TIMEOUT_MS,
      maxBytes: MEDIA_MAX_BYTES,
      maxRedirects: 3,
      headers: { Accept: 'image/*' },
    });
    expect(MEDIA_FETCH_TIMEOUT_MS).toBe(15_000);
    expect(MEDIA_MAX_BYTES).toBe(2_000_000);
    expect(storage.write).toHaveBeenCalledWith({
      key,
      content: body,
      contentType: 'image/png',
    });
    expect(result).toEqual({
      position: 1,
      mediaKind: 'image',
      sourceUrl: 'https://i.redd.it/a.png',
      storedPath: key,
      sha256: sha,
      width: 1080,
      height: 720,
      fetchStatus: 'stored',
      perceptualHash: null,
      ocrText: null,
      ocrConfidence: null,
      localFeatures: null,
    });
  });

  it('stores the perceptual fingerprint computed from real PNG bytes', async () => {
    const body = fixture('landscape.png');
    const localFeatures = await computeLocalFeatures(body);
    const sha = createHash('sha256').update(body).digest('hex');
    http.get.mockResolvedValue(response(body));

    const result = await service.captureImage('https://i.redd.it/a.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(storage.write).toHaveBeenCalledWith({
      key: `reddit/images/${sha}.png`,
      content: body,
      contentType: 'image/png',
    });
    expect(result).toEqual({
      position: 0,
      mediaKind: 'image',
      sourceUrl: 'https://i.redd.it/a.png',
      storedPath: `reddit/images/${sha}.png`,
      sha256: sha,
      width: 480,
      height: 360,
      fetchStatus: 'stored',
      perceptualHash: 'dhash64-v1:707373ba98f17124',
      ocrText: null,
      ocrConfidence: null,
      localFeatures,
    });
  });

  it('extracts deterministic local features from real PNG bytes without changing stored bytes', async () => {
    const body = readFileSync(
      join(__dirname, '__fixtures__', 'local-features', 'scene.png'),
    );
    const expected = await computeLocalFeatures(body);
    expect(expected).not.toBeNull();
    http.get.mockResolvedValue(response(body));
    const configured = new PostMediaCaptureService(
      http as unknown as SafeHttpClient,
      storage as unknown as StorageService,
      {
        get: (key: string) =>
          key === 'OCR_TESSERACT_PATH' ? '/definitely/missing/tesseract' : null,
      } as unknown as ConfigService,
    );

    const first = await configured.captureImage('https://i.redd.it/scene.png', {
      position: 0,
      mediaKind: 'image',
    });
    const second = await configured.captureImage(
      'https://i.redd.it/scene.png',
      {
        position: 0,
        mediaKind: 'image',
      },
    );

    expect(first.fetchStatus).toBe('stored');
    expect(first.localFeatures).toBe(expected);
    expect(second.localFeatures).toBe(expected);
    expect(parseLocalFeatures(first.localFeatures)).not.toBeNull();
    const sha = createHash('sha256').update(body).digest('hex');
    expect(storage.write).toHaveBeenCalledWith({
      key: `reddit/images/${sha}.png`,
      content: body,
      contentType: 'image/png',
    });
  });

  it('stores GIF, WebP and corrupt PNG bytes with null local features and OCR', async () => {
    const gif = fixture('unsupported.gif');
    const webp = fixture('unsupported.webp');
    const corruptPng = readFileSync(
      join(__dirname, '__fixtures__', 'local-features', 'scene.png'),
    ).subarray(0, 120);
    for (const [index, body] of [gif, webp, corruptPng].entries()) {
      http.get.mockResolvedValue(response(body));
      const result = await service.captureImage(
        `https://i.redd.it/unsupported-${index}`,
        { position: index, mediaKind: 'image' },
      );
      expect(result.fetchStatus).toBe('stored');
      expect(result.localFeatures).toBeNull();
      expect(result.perceptualHash).toBeNull();
      expect(result.ocrText).toBeNull();
      expect(result.ocrConfidence).toBeNull();
    }
    expect(storage.write).toHaveBeenCalledTimes(3);
  });

  it('uses configured fetch bounds', async () => {
    const configured = new PostMediaCaptureService(
      http as unknown as SafeHttpClient,
      storage as unknown as StorageService,
      {
        get: (key: string) => {
          if (key === 'MEDIA_FETCH_TIMEOUT_MS') return '2500';
          if (key === 'MEDIA_MAX_BYTES') return '4096';
          if (key === 'MEDIA_REDIRECT_LIMIT') return '2';
          return null;
        },
      } as unknown as ConfigService,
    );

    await configured.captureImage('https://i.redd.it/a.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(http.get).toHaveBeenCalledWith('https://i.redd.it/a.png', {
      timeoutMs: 2500,
      maxBytes: 4096,
      maxRedirects: 2,
      headers: { Accept: 'image/*' },
    });
  });

  it('stores real OCR text and confidence alongside the perceptual fingerprint', async () => {
    const body = ocrFixture('headline-light.png');
    http.get.mockResolvedValue(response(body));
    const configured = new PostMediaCaptureService(
      http as unknown as SafeHttpClient,
      storage as unknown as StorageService,
      ocrConfig(),
    );

    const result = await configured.captureImage('https://i.redd.it/meme.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(result).toMatchObject({
      fetchStatus: 'stored',
      storedPath: `reddit/images/${createHash('sha256').update(body).digest('hex')}.png`,
      ocrText:
        'city council approves new light rail line after late night budget vote construction is expected to begin next spring along the waterfront corridor',
    });
    expect(typeof result.ocrConfidence).toBe('number');
    expect(result.ocrConfidence).toBeGreaterThanOrEqual(0.9);
    expect(result.ocrConfidence).toBeLessThanOrEqual(1);
    expect(result.perceptualHash ?? '').toMatch(/^dhash64-v1:[0-9a-f]{16}$/);
  });

  it('keeps capture stored with null OCR when the engine is unavailable', async () => {
    const body = ocrFixture('headline-light.png');
    http.get.mockResolvedValue(response(body));
    const configured = new PostMediaCaptureService(
      http as unknown as SafeHttpClient,
      storage as unknown as StorageService,
      ocrConfig({ OCR_TESSERACT_PATH: '/definitely/missing/tesseract' }),
    );

    const result = await configured.captureImage('https://i.redd.it/a.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(result).toMatchObject({
      fetchStatus: 'stored',
      ocrText: null,
      ocrConfidence: null,
    });
    expect(result.perceptualHash ?? '').toMatch(/^dhash64-v1:/);
    expect(storage.write).toHaveBeenCalled();
  });

  it('reuses an already stored object with the same hash', async () => {
    const body = png();
    const sha = createHash('sha256').update(body).digest('hex');
    http.get.mockResolvedValue(response(body));
    storage.exists.mockResolvedValue(true);

    const result = await service.captureImage('https://example.com/x.png', {
      position: 0,
      mediaKind: 'link_preview',
    });

    expect(storage.write).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      position: 0,
      mediaKind: 'link_preview',
      storedPath: `reddit/images/${sha}.png`,
      sha256: sha,
      fetchStatus: 'stored',
    });
  });

  it('records a failure row when the response is not 200', async () => {
    http.get.mockResolvedValue(response(Buffer.alloc(0), 404));

    const result = await service.captureImage('https://i.redd.it/missing.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(storage.write).not.toHaveBeenCalled();
    expect(result).toEqual({
      position: 0,
      mediaKind: 'image',
      sourceUrl: 'https://i.redd.it/missing.png',
      storedPath: null,
      sha256: null,
      width: null,
      height: null,
      fetchStatus: 'failed',
      perceptualHash: null,
      ocrText: null,
      ocrConfidence: null,
      localFeatures: null,
    });
  });

  it('records a failure row for unsafe or failed fetches without rejecting', async () => {
    http.get.mockRejectedValue(
      new SafeFetchError('unsafe_url', 'Refusing non-public address'),
    );

    await expect(
      service.captureImage('http://127.0.0.1/a.png', {
        position: 0,
        mediaKind: 'image',
      }),
    ).resolves.toMatchObject({ fetchStatus: 'failed', storedPath: null });

    http.get.mockRejectedValue(new SafeFetchError('body_too_large', 'too big'));
    await expect(
      service.captureImage('https://i.redd.it/huge.png', {
        position: 1,
        mediaKind: 'image',
      }),
    ).resolves.toMatchObject({ fetchStatus: 'failed', position: 1 });
  });

  it('rejects non-image bytes even when the response is 200', async () => {
    http.get.mockResolvedValue(response(Buffer.from('<html>nope</html>')));

    const result = await service.captureImage('https://i.redd.it/fake.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(result.fetchStatus).toBe('failed');
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('records a failure row when storage rejects the write', async () => {
    storage.write.mockRejectedValue(new Error('s3 down'));

    const result = await service.captureImage('https://i.redd.it/a.png', {
      position: 0,
      mediaKind: 'image',
    });

    expect(result).toMatchObject({
      fetchStatus: 'failed',
      storedPath: null,
      sha256: null,
      width: null,
      height: null,
    });
  });

  it('keeps video entries as metadata only without downloading bytes', () => {
    const result = service.captureVideoMetadata('https://v.redd.it/abc123', 0);

    expect(result).toEqual({
      position: 0,
      mediaKind: 'video',
      sourceUrl: 'https://v.redd.it/abc123',
      storedPath: null,
      sha256: null,
      width: null,
      height: null,
      fetchStatus: 'metadata_only',
      perceptualHash: null,
      ocrText: null,
      ocrConfidence: null,
      localFeatures: null,
    });
    expect(http.get).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
  });
});
