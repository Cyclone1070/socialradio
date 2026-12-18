import { createHash } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorageService } from '../infrastructure/storage/storage.service';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { detectImageFormat } from './image-dimensions';
import { computePerceptualHash } from './perceptual-hash';
import {
  OCR_DEFAULT_TIMEOUT_MS,
  recognizeImageText,
  type OcrOptions,
} from './ocr';
import {
  computeLocalFeatures,
  LOCAL_FEATURE_INIT_TIMEOUT_MS,
} from './local-features';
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
  private readonly fetchTimeoutMs: number;
  private readonly maxFetchBytes: number;
  private readonly maxRedirects: number;
  private readonly ocrOptions: OcrOptions;
  private readonly localFeaturesTimeoutMs: number;

  constructor(
    private readonly http: SafeHttpClient,
    private readonly storage: StorageService,
    @Optional() config?: ConfigService,
  ) {
    this.fetchTimeoutMs = this.number(
      config?.get<string>('MEDIA_FETCH_TIMEOUT_MS'),
      MEDIA_FETCH_TIMEOUT_MS,
    );
    this.maxFetchBytes = this.number(
      config?.get<string>('MEDIA_MAX_BYTES'),
      MEDIA_MAX_BYTES,
    );
    this.maxRedirects = this.number(
      config?.get<string>('MEDIA_REDIRECT_LIMIT'),
      MEDIA_REDIRECT_LIMIT,
    );
    const tesseractPath = config?.get<string>('OCR_TESSERACT_PATH')?.trim();
    const tessdataDir = config?.get<string>('OCR_TESSDATA_DIR')?.trim();
    const language = config?.get<string>('OCR_LANGUAGE')?.trim();
    this.ocrOptions = {
      ...(tesseractPath ? { tesseractPath } : {}),
      ...(tessdataDir ? { tessdataDir } : {}),
      ...(language ? { language } : {}),
      timeoutMs: this.number(
        config?.get<string>('OCR_TIMEOUT_MS'),
        OCR_DEFAULT_TIMEOUT_MS,
      ),
    };
    this.localFeaturesTimeoutMs = this.number(
      config?.get<string>('LOCAL_FEATURES_TIMEOUT_MS'),
      LOCAL_FEATURE_INIT_TIMEOUT_MS,
    );
  }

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
      perceptualHash: null,
      ocrText: null,
      ocrConfidence: null,
      localFeatures: null,
    });

    try {
      const response = await this.http.get(sourceUrl, {
        timeoutMs: this.fetchTimeoutMs,
        maxBytes: this.maxFetchBytes,
        maxRedirects: this.maxRedirects,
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
      const perceptualHash = computePerceptualHash(response.body);
      const ocr = await recognizeImageText(response.body, this.ocrOptions);
      let localFeatures: string | null = null;
      try {
        localFeatures = await computeLocalFeatures(response.body, {
          timeoutMs: this.localFeaturesTimeoutMs,
        });
      } catch {
        localFeatures = null;
      }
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
        perceptualHash,
        ocrText: ocr?.text ?? null,
        ocrConfidence: ocr?.confidence ?? null,
        localFeatures,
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
      perceptualHash: null,
      ocrText: null,
      ocrConfidence: null,
      localFeatures: null,
    };
  }

  private number(raw: string | undefined, fallback: number): number {
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
