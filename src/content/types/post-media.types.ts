export const POST_MEDIA_KINDS = ['image', 'video', 'link_preview'] as const;
export type PostMediaKind = (typeof POST_MEDIA_KINDS)[number];

export const POST_MEDIA_FETCH_STATUSES = [
  'stored',
  'failed',
  'metadata_only',
] as const;
export type PostMediaFetchStatus = (typeof POST_MEDIA_FETCH_STATUSES)[number];

/** A persisted post_media row exposed through the content read boundary. */
export interface PostMediaData {
  id: string;
  position: number;
  mediaKind: PostMediaKind;
  sourceUrl: string;
  storedPath: string | null;
  sha256: string | null;
  width: number | null;
  height: number | null;
  fetchStatus: PostMediaFetchStatus;
  /**
   * Fingerprint of the stored raster bytes (`dhash64-v1:<16 hex>`), or null
   * when the object was missing, unsupported or not decodable. Optional so
   * previously stored story snapshots without the field remain readable.
   */
  perceptualHash?: string | null;
  /**
   * Normalized OCR text extracted locally from stored PNG/JPEG bytes, capped at
   * `OCR_MAX_TEXT_CHARS`, or null when OCR was absent, unusable or failed.
   * Optional so previously stored story snapshots without the field stay readable.
   */
  ocrText?: string | null;
  /** Character-weighted mean tesseract word confidence in [0, 1], or null. */
  ocrConfidence?: number | null;
  /**
   * Versioned local-feature payload (`orb256-v1:<json>`) extracted from stored
   * PNG/JPEG bytes by OpenCV.js ORB, capped in pixels/features/payload, or
   * null when extraction was unavailable, unsupported or failed. Optional so
   * previously stored snapshots without the field remain readable.
   */
  localFeatures?: string | null;
}

/** Captured media metadata ready to be persisted against a post. */
export type CapturedPostMedia = Omit<PostMediaData, 'id'>;
