import { Injectable } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';
import { createServiceLogger } from '../logging/logging.module';
import type { ModelImageInput } from './model-image-input';

function imageMediaType(bytes: Buffer): string | null {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (bytes.length >= 10) {
    const header = bytes.toString('ascii', 0, 6);
    if (header === 'GIF87a' || header === 'GIF89a') return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Reads stored raster objects for provider messages. Duplicate references are
 * loaded once, and missing/corrupt objects are skipped with a warning so image
 * transport never hides the text material or blocks a story on one bad object.
 */
@Injectable()
export class ModelImageLoader {
  private readonly logger = createServiceLogger(ModelImageLoader.name);

  constructor(private readonly storage: StorageService) {}

  async load(paths: readonly string[]): Promise<ModelImageInput[]> {
    const seen = new Set<string>();
    const images: ModelImageInput[] = [];
    for (const rawPath of paths) {
      const path = rawPath.trim();
      if (!path || seen.has(path)) continue;
      seen.add(path);
      try {
        const bytes = await this.storage.read(path);
        const mediaType = imageMediaType(bytes);
        if (!mediaType) {
          this.logger.warn(
            { path },
            'stored object is not a supported raster image',
          );
          continue;
        }
        images.push({ mediaType, dataBase64: bytes.toString('base64') });
      } catch (error) {
        this.logger.warn(
          { path, err: error instanceof Error ? error.message : String(error) },
          'could not read stored image for model input',
        );
      }
    }
    return images;
  }
}
