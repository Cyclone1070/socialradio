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
}

/** Captured media metadata ready to be persisted against a post. */
export type CapturedPostMedia = Omit<PostMediaData, 'id'>;
