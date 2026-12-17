import { createHash } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MAX_LINK_TEXT_CHARS,
  extractLinkContent,
  truncateLinkText,
} from './link-snapshot.extractor';
import { PostMediaCaptureService } from './post-media-capture.service';
import { SafeFetchError, SafeHttpClient } from './safe-http.client';
import type {
  LinkSnapshot,
  LinkSnapshotFailureCode,
} from './types/link-snapshot.types';
import type { CapturedPostMedia } from './types/post-media.types';
import { canonicalizeUrl } from './url-canonicalizer';

export const LINK_FETCH_TIMEOUT_MS = 15_000;
export const LINK_MAX_BYTES = 2_000_000;
export const LINK_MAX_REDIRECTS = 3;
export const LINK_SNAPSHOT_CACHE_LIMIT = 100;
export const LINK_ACCEPT_HEADER =
  'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.1';

export interface LinkSnapshotResult {
  snapshot: LinkSnapshot;
  media: CapturedPostMedia[];
}

interface CacheEntry {
  snapshot: LinkSnapshot;
  media: CapturedPostMedia[];
  imageSources: string[];
}

function cloneSnapshot(snapshot: LinkSnapshot): LinkSnapshot {
  return {
    ...snapshot,
    images: snapshot.images.map((image) => ({ ...image })),
  };
}

function failedMediaRow(
  sourceUrl: string,
  position: number,
): CapturedPostMedia {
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

/**
 * Code-owned link snapshots for external link posts and Reddit-thread links.
 * The HTTP client enforces the safe-fetch envelope (public DNS, pinned IP,
 * manual redirects, timeout and decompressed byte cap). Extraction keeps only
 * compact text and stored-media references; raw HTML is never persisted.
 */
@Injectable()
export class LinkSnapshotService {
  private readonly byUrl = new Map<string, CacheEntry>();
  private readonly byHash = new Map<string, CacheEntry>();
  private readonly fetchTimeoutMs: number;
  private readonly maxFetchBytes: number;
  private readonly maxRedirects: number;

  constructor(
    private readonly http: SafeHttpClient,
    private readonly media: PostMediaCaptureService,
    @Optional() config?: ConfigService,
  ) {
    this.fetchTimeoutMs = this.number(
      config?.get<string>('LINK_FETCH_TIMEOUT_MS'),
      LINK_FETCH_TIMEOUT_MS,
    );
    this.maxFetchBytes = this.number(
      config?.get<string>('LINK_MAX_BYTES'),
      LINK_MAX_BYTES,
    );
    this.maxRedirects = this.number(
      config?.get<string>('LINK_MAX_REDIRECTS'),
      LINK_MAX_REDIRECTS,
    );
  }

  async capture(rawUrl: string): Promise<LinkSnapshotResult> {
    let canonical: string;
    try {
      canonical = canonicalizeUrl(rawUrl);
    } catch {
      return {
        snapshot: this.failureSnapshot(null, null, 'unsafe_url'),
        media: [],
      };
    }

    const cached = this.byUrl.get(canonical);
    if (cached) return this.cloneResult(cached);

    let response;
    try {
      response = await this.http.get(canonical, {
        timeoutMs: this.fetchTimeoutMs,
        maxBytes: this.maxFetchBytes,
        maxRedirects: this.maxRedirects,
        headers: { Accept: LINK_ACCEPT_HEADER },
      });
    } catch (err: unknown) {
      const code: LinkSnapshotFailureCode =
        err instanceof SafeFetchError ? err.code : 'network_error';
      return {
        snapshot: this.failureSnapshot(canonical, null, code),
        media: [],
      };
    }

    const finalUrl = response.finalUrl;
    if (
      response.status === 401 ||
      response.status === 402 ||
      response.status === 403
    ) {
      return {
        snapshot: this.failureSnapshot(canonical, finalUrl, 'auth_wall'),
        media: [],
      };
    }
    if (response.status !== 200) {
      return {
        snapshot: this.failureSnapshot(canonical, finalUrl, 'http_error'),
        media: [],
      };
    }

    let extracted;
    try {
      extracted = await extractLinkContent({
        body: response.body,
        contentType: response.headers.get('content-type'),
        finalUrl,
      });
    } catch {
      return {
        snapshot: this.failureSnapshot(
          canonical,
          finalUrl,
          'extraction_failed',
        ),
        media: [],
      };
    }
    if (extracted.status === 'failed' || !extracted.text) {
      return {
        snapshot: this.failureSnapshot(
          canonical,
          finalUrl,
          extracted.failureCode ?? 'extraction_failed',
        ),
        media: [],
      };
    }

    const fullText = extracted.text;
    const { text, truncated } = truncateLinkText(fullText, MAX_LINK_TEXT_CHARS);
    const contentHash = createHash('sha256').update(fullText).digest('hex');
    const images = extracted.images;
    const imageSources = images.map((image) => image.url);
    const hashEntry = this.byHash.get(contentHash);
    const canReuseImages =
      hashEntry !== undefined &&
      hashEntry.imageSources.length === imageSources.length &&
      hashEntry.imageSources.every(
        (source, index) => source === imageSources[index],
      );

    let media: CapturedPostMedia[];
    let snapshotImages: LinkSnapshot['images'];

    if (canReuseImages) {
      media = hashEntry.media.map((item) => ({ ...item }));
      snapshotImages = media.map((item, index) => ({
        position: item.position,
        storedPath: item.storedPath,
        sha256: item.sha256,
        width: item.width,
        height: item.height,
        caption: images[index].caption,
        fetchStatus: item.fetchStatus,
      }));
    } else {
      media = [];
      snapshotImages = [];
      for (let index = 0; index < images.length; index++) {
        const image = images[index];
        let captured: CapturedPostMedia;
        try {
          captured = await this.media.captureImage(image.url, {
            position: index,
            mediaKind: 'link_preview',
          });
        } catch {
          captured = failedMediaRow(image.url, index);
        }
        media.push(captured);
        snapshotImages.push({
          position: index,
          storedPath: captured.storedPath,
          sha256: captured.sha256,
          width: captured.width,
          height: captured.height,
          caption: image.caption,
          fetchStatus: captured.fetchStatus,
        });
      }
    }

    const snapshot: LinkSnapshot = {
      status: 'ok',
      canonicalUrl: canonical,
      finalUrl,
      title: extracted.title,
      siteName: extracted.siteName,
      author: extracted.author,
      publishedAt: extracted.publishedAt,
      text,
      truncated,
      images: snapshotImages,
      failureCode: null,
      contentHash,
    };
    const entry: CacheEntry = { snapshot, media, imageSources };
    this.remember(canonical, contentHash, entry);
    return this.cloneResult(entry);
  }

  private failureSnapshot(
    canonicalUrl: string | null,
    finalUrl: string | null,
    failureCode: LinkSnapshotFailureCode,
  ): LinkSnapshot {
    return {
      status: 'failed',
      canonicalUrl,
      finalUrl,
      title: null,
      siteName: null,
      author: null,
      publishedAt: null,
      text: null,
      truncated: false,
      images: [],
      failureCode,
      contentHash: null,
    };
  }

  private remember(
    canonicalUrl: string,
    contentHash: string,
    entry: CacheEntry,
  ): void {
    this.store(this.byUrl, canonicalUrl, entry);
    this.store(this.byHash, contentHash, entry);
  }

  private store(
    cache: Map<string, CacheEntry>,
    key: string,
    entry: CacheEntry,
  ): void {
    cache.delete(key);
    cache.set(key, entry);
    for (const key of cache.keys()) {
      if (cache.size <= LINK_SNAPSHOT_CACHE_LIMIT) break;
      cache.delete(key);
    }
  }

  private cloneResult(entry: CacheEntry): LinkSnapshotResult {
    return {
      snapshot: cloneSnapshot(entry.snapshot),
      media: entry.media.map((item) => ({ ...item })),
    };
  }

  private number(raw: string | undefined, fallback: number): number {
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
