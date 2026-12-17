import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { StorageService } from '../infrastructure/storage/storage.service';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { detectImageFormat } from './image-dimensions';
import { SafeHttpClient } from './safe-http.client';
import type {
  CapturedPostMedia,
  PostMediaKind,
} from './types/post-media.types';

export const MEDIA_FETCH_TIMEOUT_MS = 15_000;
export const MEDIA_MAX_BYTES = 2_000_000;
export const MEDIA_REDIRECT_LIMIT = 3;
export const MEDIA_STORAGE_PREFIX = 'reddit/images';

export interface CaptureImageOptions {
  position: number;
  mediaKind: PostMediaKind;
}

/**
 * Downloads and stores image bytes for Reddit posts and link snapshots under
 * the same safe-fetch envelope as RSS. Every failure becomes a failed media
 * row instead of throwing, so a post is never lost because an image was not
 * downloadable.
 */
@Injectable()
export class PostMediaCaptureService {
  private readonly logger = createServiceLogger(PostMediaCaptureService.name);

  constructor(
    private readonly http: SafeHttpClient,
    private readonly storage: StorageService,
  ) {}

  async captureImage(
    sourceUrl: string,
    options: CaptureImageOptions,
  ): Promise<CapturedPostMedia> {
    const { position, mediaKind } = options;
    const failed = (): CapturedPostMedia => ({
      position,
      mediaKind,
      sourceUrl,
      storedPath: null,
      sha256: null,
      width: null,
      height: null,
      fetchStatus: 'failed',
    });

    try {
      const response = await this.http.get(sourceUrl, {
        timeoutMs: MEDIA_FETCH_TIMEOUT_MS,
        maxBytes: MEDIA_MAX_BYTES,
        maxRedirects: MEDIA_REDIRECT_LIMIT,
        headers: { Accept: 'image/*' },
      });
      if (response.status !== 200) {
        this.logger.warn(
          { sourceUrl, position, status: response.status },
          'post media download returned a non-200 status',
        );
        return failed();
      }
      const format = detectImageFormat(response.body);
      if (!format) {
        this.logger.warn(
          { sourceUrl, position },
          'post media response was not a supported image',
        );
        return failed();
      }
      const sha256 = createHash('sha256').update(response.body).digest('hex');
      const key = `${MEDIA_STORAGE_PREFIX}/${sha256}.${format.extension}`;
      if (!(await this.storage.exists(key))) {
        await this.storage.write({
          key,
          content: response.body,
          contentType: format.mime,
        });
      }
      return {
        position,
        mediaKind,
        sourceUrl,
        storedPath: key,
        sha256,
        width: format.width,
        height: format.height,
        fetchStatus: 'stored',
      };
    } catch (err: unknown) {
      this.logger.warn(
        {
          sourceUrl,
          position,
          err: err instanceof Error ? err.message : String(err),
        },
        'post media capture failed',
      );
      return failed();
    }
  }

  /** Video-only entries keep a source URL and metadata; bytes are never fetched. */
  captureVideoMetadata(sourceUrl: string, position = 0): CapturedPostMedia {
    return {
      position,
      mediaKind: 'video',
      sourceUrl: sourceUrl.trim(),
      storedPath: null,
      sha256: null,
      width: null,
      height: null,
      fetchStatus: 'metadata_only',
    };
  }
}
