import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  LINK_ACCEPT_HEADER,
  LINK_FETCH_TIMEOUT_MS,
  LINK_MAX_BYTES,
  LINK_MAX_REDIRECTS,
  LinkSnapshotService,
} from './link-snapshot.service';
import { PostMediaCaptureService } from './post-media-capture.service';
import {
  SafeFetchError,
  SafeHttpClient,
  type SafeHttpResult,
} from './safe-http.client';
import type { CapturedPostMedia } from './types/post-media.types';

const LONG_ARTICLE =
  'The bridge reopened after months of repairs and residents gathered to watch the first crossing. '.repeat(
    6,
  ) +
  'Officials said the new span would cut commute times and improve safety for cyclists and pedestrians. '.repeat(
    6,
  );

function htmlResponse(
  body: string,
  options: {
    status?: number;
    finalUrl?: string;
    contentType?: string | null;
  } = {},
): SafeHttpResult {
  const contentType = options.contentType ?? 'text/html; charset=utf-8';
  return {
    status: options.status ?? 200,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'content-type' ? contentType : null,
    },
    body: Buffer.from(body),
    finalUrl: options.finalUrl ?? 'https://example.com/final',
    redirects: 0,
  };
}

function storedMedia(sourceUrl: string, position: number): CapturedPostMedia {
  return {
    position,
    mediaKind: 'link_preview',
    sourceUrl,
    storedPath: 'reddit/images/hash.jpg',
    sha256: 'a'.repeat(64),
    width: 800,
    height: 600,
    fetchStatus: 'stored',
  };
}

function failedMedia(sourceUrl: string, position: number): CapturedPostMedia {
  return {
    position,
    mediaKind: 'link_preview',
    sourceUrl,
    storedPath: null,
    sha256: null,
    width: null,
    height: null,
    fetchStatus: 'failed',
  };
}

describe('LinkSnapshotService', () => {
  const http = { get: jest.fn() };
  const media = { captureImage: jest.fn() };
  let service: LinkSnapshotService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LinkSnapshotService(
      http as unknown as SafeHttpClient,
      media as unknown as PostMediaCaptureService,
    );
  });

  it('uses configured fetch bounds', async () => {
    http.get.mockResolvedValue(htmlResponse('<html><body>tiny</body></html>'));
    const configured = new LinkSnapshotService(
      http as unknown as SafeHttpClient,
      media as unknown as PostMediaCaptureService,
      {
        get: (key: string) => {
          if (key === 'LINK_FETCH_TIMEOUT_MS') return '3000';
          if (key === 'LINK_MAX_BYTES') return '8192';
          if (key === 'LINK_MAX_REDIRECTS') return '1';
          return null;
        },
      } as unknown as ConfigService,
    );

    await configured.capture('https://example.com/a');

    expect(http.get).toHaveBeenCalledWith('https://example.com/a', {
      timeoutMs: 3000,
      maxBytes: 8192,
      maxRedirects: 1,
      headers: { Accept: LINK_ACCEPT_HEADER },
    });
  });

  it('fetches within the safe envelope and builds a snapshot with stored media references', async () => {
    const html = `<html><head><title>Readable Title</title>
      <meta property="og:site_name" content="Example News">
      <meta name="author" content="Ada Lovelace">
      <meta property="article:published_time" content="2026-12-16T10:00:00.000Z">
      </head><body><article>
      <h1>Readable Title</h1>
      <p>${LONG_ARTICLE}</p>
      <figure><img src="/img/photo.jpg" alt="Photo alt" width="800" height="600"><figcaption>Photo caption</figcaption></figure>
      <p>${LONG_ARTICLE}</p>
      <img src="https://cdn.example.com/extra.png" alt="Extra">
      </article><script>window.secret = 'x';</script></body></html>`;
    http.get.mockResolvedValue(htmlResponse(html));
    media.captureImage.mockImplementation(
      (url: string, options: { position: number }) => {
        if (options.position === 0)
          return Promise.resolve(storedMedia(url, options.position));
        return Promise.resolve(failedMedia(url, options.position));
      },
    );

    const result = await service.capture(
      'https://Example.com/story/?utm_source=reddit#top',
    );

    expect(http.get).toHaveBeenCalledWith('https://example.com/story', {
      timeoutMs: LINK_FETCH_TIMEOUT_MS,
      maxBytes: LINK_MAX_BYTES,
      maxRedirects: LINK_MAX_REDIRECTS,
      headers: {
        Accept:
          'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.1',
      },
    });
    expect(LINK_FETCH_TIMEOUT_MS).toBe(15_000);
    expect(LINK_MAX_BYTES).toBe(2_000_000);
    expect(LINK_MAX_REDIRECTS).toBe(3);
    expect(media.captureImage).toHaveBeenNthCalledWith(
      1,
      'https://example.com/img/photo.jpg',
      { position: 0, mediaKind: 'link_preview' },
    );
    expect(media.captureImage).toHaveBeenNthCalledWith(
      2,
      'https://cdn.example.com/extra.png',
      { position: 1, mediaKind: 'link_preview' },
    );
    expect(result.media).toEqual([
      storedMedia('https://example.com/img/photo.jpg', 0),
      failedMedia('https://cdn.example.com/extra.png', 1),
    ]);
    expect(result.snapshot).toMatchObject({
      status: 'ok',
      canonicalUrl: 'https://example.com/story',
      finalUrl: 'https://example.com/final',
      title: 'Readable Title',
      siteName: 'Example News',
      author: 'Ada Lovelace',
      publishedAt: '2026-12-16T10:00:00.000Z',
      truncated: false,
      failureCode: null,
    });
    expect(result.snapshot.text).toContain('The bridge reopened');
    expect(result.snapshot.contentHash).toBe(
      createHash('sha256').update(result.snapshot.text!).digest('hex'),
    );
    expect(result.snapshot.images).toEqual([
      {
        position: 0,
        storedPath: 'reddit/images/hash.jpg',
        sha256: 'a'.repeat(64),
        width: 800,
        height: 600,
        caption: 'Photo caption',
        fetchStatus: 'stored',
      },
      {
        position: 1,
        storedPath: null,
        sha256: null,
        width: null,
        height: null,
        caption: 'Extra',
        fetchStatus: 'failed',
      },
    ]);
    const serialized = JSON.stringify(result.snapshot);
    expect(serialized).not.toContain('<script');
    expect(serialized).not.toContain('<article');
    expect(serialized).not.toContain('window.secret');
  });

  it('reuses identical snapshots by canonical URL and returns defensive copies', async () => {
    const html = `<html><head><title>Readable Title</title></head><body><article><p>${LONG_ARTICLE}</p></article></body></html>`;
    http.get.mockResolvedValue(htmlResponse(html));

    const first = await service.capture(
      'https://example.com/story?utm_medium=x',
    );
    first.snapshot.title = 'mutated';
    const second = await service.capture('https://example.com/story');

    expect(http.get).toHaveBeenCalledTimes(1);
    expect(second.snapshot.title).toBe('Readable Title');
    expect(second.snapshot.text).toBe(first.snapshot.text);
  });

  it('reuses identical content by content hash across different URLs', async () => {
    const html = `<html><head><title>Same</title></head><body><article>
      <p>${LONG_ARTICLE}</p>
      <img src="https://cdn.example.com/shared.png" alt="Shared">
      </article></body></html>`;
    http.get.mockResolvedValueOnce(
      htmlResponse(html, { finalUrl: 'https://example.com/a' }),
    );
    http.get.mockResolvedValueOnce(
      htmlResponse(html, { finalUrl: 'https://example.com/b' }),
    );
    media.captureImage.mockImplementation(
      (url: string, options: { position: number }) =>
        Promise.resolve(storedMedia(url, options.position)),
    );

    const first = await service.capture('https://example.com/a');
    const second = await service.capture('https://example.com/b');

    expect(http.get).toHaveBeenCalledTimes(2);
    expect(media.captureImage).toHaveBeenCalledTimes(1);
    expect(second.snapshot.canonicalUrl).toBe('https://example.com/b');
    expect(second.snapshot.finalUrl).toBe('https://example.com/b');
    expect(second.snapshot.contentHash).toBe(first.snapshot.contentHash);
    expect(second.snapshot.images).toEqual(first.snapshot.images);
    expect(second.media).toEqual(first.media);
  });

  it('truncates long text at a paragraph boundary and flags it', async () => {
    const paragraph =
      'This paragraph is repeated to build a long article body that exceeds the snapshot cap. ';
    const body = Array.from({ length: 280 }, () => `<p>${paragraph}</p>`).join(
      '',
    );
    http.get.mockResolvedValue(
      htmlResponse(
        `<html><head><title>Long</title></head><body><article>${body}</article></body></html>`,
      ),
    );

    const result = await service.capture('https://example.com/long');

    expect(result.snapshot.status).toBe('ok');
    expect(result.snapshot.truncated).toBe(true);
    expect(result.snapshot.text!.length).toBeLessThanOrEqual(20_000);
    expect(result.snapshot.text!.length).toBeGreaterThan(10_000);
    expect(result.snapshot.text!.endsWith('.')).toBe(true);
  });

  it('normalises plain text responses end to end', async () => {
    http.get.mockResolvedValue(
      htmlResponse('First paragraph.\n\n\nSecond paragraph with detail.', {
        contentType: 'text/plain; charset=utf-8',
        finalUrl: 'https://example.com/notes.txt',
      }),
    );

    const result = await service.capture('https://example.com/notes.txt');

    expect(result.snapshot).toMatchObject({
      status: 'ok',
      title: null,
      siteName: 'example.com',
      author: null,
      publishedAt: null,
      text: 'First paragraph.\n\nSecond paragraph with detail.',
      truncated: false,
      images: [],
      failureCode: null,
    });
  });

  it('stores a failure snapshot for non-2xx responses and auth walls', async () => {
    http.get.mockResolvedValueOnce(
      htmlResponse('not found', {
        status: 404,
        finalUrl: 'https://example.com/missing',
      }),
    );
    const notFound = await service.capture('https://example.com/missing');
    expect(notFound).toEqual({
      snapshot: {
        status: 'failed',
        canonicalUrl: 'https://example.com/missing',
        finalUrl: 'https://example.com/missing',
        title: null,
        siteName: null,
        author: null,
        publishedAt: null,
        text: null,
        truncated: false,
        images: [],
        failureCode: 'http_error',
        contentHash: null,
      },
      media: [],
    });

    http.get.mockResolvedValueOnce(
      htmlResponse('<html><body>Sign in</body></html>', { status: 403 }),
    );
    const forbidden = await service.capture('https://example.com/private');
    expect(forbidden.snapshot.failureCode).toBe('auth_wall');
    expect(forbidden.media).toEqual([]);
  });

  it('maps safe-fetch errors and invalid URLs to failure snapshots without throwing', async () => {
    const codes = [
      'unsafe_url',
      'invalid_redirect',
      'too_many_redirects',
      'body_too_large',
      'timeout',
      'network_error',
    ] as const;
    for (const code of codes) {
      http.get.mockRejectedValueOnce(new SafeFetchError(code, 'failed'));
      const result = await service.capture(`https://example.com/${code}`);
      expect(result.snapshot).toMatchObject({
        status: 'failed',
        canonicalUrl: `https://example.com/${code}`,
        finalUrl: null,
        failureCode: code,
        text: null,
        contentHash: null,
      });
      expect(result.media).toEqual([]);
    }

    const invalid = await service.capture('ftp://example.com/file');
    expect(invalid.snapshot).toMatchObject({
      status: 'failed',
      canonicalUrl: null,
      finalUrl: null,
      failureCode: 'unsafe_url',
    });
    expect(http.get).toHaveBeenCalledTimes(codes.length);
  });

  it('stores an extraction failure status when the page has no readable content', async () => {
    http.get.mockResolvedValue(
      htmlResponse('<html><head><title></title></head><body></body></html>', {
        finalUrl: 'https://example.com/empty',
      }),
    );

    const result = await service.capture('https://example.com/empty');

    expect(result).toEqual({
      snapshot: {
        status: 'failed',
        canonicalUrl: 'https://example.com/empty',
        finalUrl: 'https://example.com/empty',
        title: null,
        siteName: null,
        author: null,
        publishedAt: null,
        text: null,
        truncated: false,
        images: [],
        failureCode: 'empty',
        contentHash: null,
      },
      media: [],
    });
  });

  it('records a failed media row when image capture throws unexpectedly', async () => {
    const html = `<html><head><title>Readable Title</title></head><body><article>
      <p>${LONG_ARTICLE}</p>
      <img src="https://cdn.example.com/a.png" alt="A">
      </article></body></html>`;
    http.get.mockResolvedValue(htmlResponse(html));
    media.captureImage.mockRejectedValue(new Error('unexpected'));

    const result = await service.capture('https://example.com/images');

    expect(result.snapshot.status).toBe('ok');
    expect(result.snapshot.images).toEqual([
      {
        position: 0,
        storedPath: null,
        sha256: null,
        width: null,
        height: null,
        caption: 'A',
        fetchStatus: 'failed',
      },
    ]);
    expect(result.media).toEqual([
      failedMedia('https://cdn.example.com/a.png', 0),
    ]);
  });
});
