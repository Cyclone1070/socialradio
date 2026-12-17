import { Injectable } from '@nestjs/common';
import { LinkSnapshotService } from './link-snapshot.service';
import { PostMediaCaptureService } from './post-media-capture.service';
import type {
  LinkSnapshot,
  LinkSnapshotFailureCode,
} from './types/link-snapshot.types';
import type { CapturedPostMedia } from './types/post-media.types';
import type { RedditPostKind } from './types/post.types';
import { canonicalizeUrl } from './url-canonicalizer';

export interface RedditMaterialPost {
  url?: string | null;
  kind?: RedditPostKind | null;
  link_url?: string | null;
  image_urls?: string[] | null;
}

export interface PreparedRedditMaterial {
  linkUrl: string | null;
  linkSnapshot: LinkSnapshot | null;
  media: CapturedPostMedia[];
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function canonicalLink(raw: string): string {
  try {
    return canonicalizeUrl(raw);
  } catch {
    return raw.trim();
  }
}

function failedMedia(sourceUrl: string, position: number): CapturedPostMedia {
  return {
    position,
    mediaKind: 'image',
    sourceUrl,
    storedPath: null,
    sha256: null,
    width: null,
    height: null,
    fetchStatus: 'failed',
  };
}

function failedSnapshot(
  canonicalUrl: string | null,
  failureCode: LinkSnapshotFailureCode,
): LinkSnapshot {
  return {
    status: 'failed',
    canonicalUrl,
    finalUrl: null,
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

/**
 * Turns the fetcher's post material fields into captured media rows and a
 * link snapshot. Every network or extraction error becomes a stored failure
 * status rather than aborting post persistence.
 */
@Injectable()
export class RedditMaterialService {
  constructor(
    private readonly mediaCapture: PostMediaCaptureService,
    private readonly linkSnapshots: LinkSnapshotService,
  ) {}

  async prepareForPost(
    post: RedditMaterialPost,
  ): Promise<PreparedRedditMaterial> {
    const kind = post.kind ?? 'unknown';

    if (kind === 'image' || kind === 'gallery') {
      const urls = (post.image_urls ?? [])
        .map((url) => clean(url))
        .filter((url): url is string => url !== null);
      const media: CapturedPostMedia[] = [];
      for (let index = 0; index < urls.length; index++) {
        const sourceUrl = urls[index];
        try {
          media.push(
            await this.mediaCapture.captureImage(sourceUrl, {
              position: index,
              mediaKind: 'image',
            }),
          );
        } catch {
          media.push(failedMedia(sourceUrl, index));
        }
      }
      return { linkUrl: null, linkSnapshot: null, media };
    }

    if (kind === 'video') {
      const sourceUrl = clean(post.link_url) ?? clean(post.url);
      if (!sourceUrl) {
        return { linkUrl: null, linkSnapshot: null, media: [] };
      }
      try {
        return {
          linkUrl: null,
          linkSnapshot: null,
          media: [this.mediaCapture.captureVideoMetadata(sourceUrl, 0)],
        };
      } catch {
        return {
          linkUrl: null,
          linkSnapshot: null,
          media: [
            {
              position: 0,
              mediaKind: 'video',
              sourceUrl,
              storedPath: null,
              sha256: null,
              width: null,
              height: null,
              fetchStatus: 'metadata_only',
            },
          ],
        };
      }
    }

    if (kind === 'link' || kind === 'reddit_link') {
      const rawTarget = clean(post.link_url);
      if (!rawTarget) {
        return {
          linkUrl: null,
          linkSnapshot: failedSnapshot(null, 'missing_url'),
          media: [],
        };
      }
      const linkUrl = canonicalLink(rawTarget);
      try {
        const result = await this.linkSnapshots.capture(linkUrl);
        return {
          linkUrl,
          linkSnapshot: result.snapshot,
          media: result.media,
        };
      } catch {
        return {
          linkUrl,
          linkSnapshot: failedSnapshot(linkUrl, 'extraction_failed'),
          media: [],
        };
      }
    }

    return { linkUrl: null, linkSnapshot: null, media: [] };
  }
}
