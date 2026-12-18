import { GROUPING_CONSTANTS } from './constants';

export const GROUPING_METHODS = [
  'exact',
  'minhash',
  'simhash',
  'image',
] as const;
export type GroupingMethod = (typeof GROUPING_METHODS)[number];

/** Evidence a grouping matcher records for one compared pair. */
export interface MatchEvidence {
  method: GroupingMethod;
  score: number | null;
  sameStory: boolean;
  methodVersion: string;
}

export const GROUPING_METHOD_VERSION = GROUPING_CONSTANTS.version;

/**
 * Image evidence kinds in the locked grouping pipeline. Exact stored SHA-256
 * identity, gallery order, perceptual hashes, local OCR text and verified
 * local features are implemented; OCR text is not local-feature evidence.
 */
export const IMAGE_EVIDENCE_KINDS = [
  'exact-sha256',
  'gallery-order',
  'perceptual-hash',
  'ocr-text',
  'local-features',
] as const;
export type ImageEvidenceKind = (typeof IMAGE_EVIDENCE_KINDS)[number];

export const IMPLEMENTED_IMAGE_EVIDENCE_KINDS = [
  'exact-sha256',
  'gallery-order',
  'perceptual-hash',
  'ocr-text',
  'local-features',
] as const satisfies readonly ImageEvidenceKind[];
export type ImplementedImageEvidenceKind =
  (typeof IMPLEMENTED_IMAGE_EVIDENCE_KINDS)[number];

/** Image stages deliberately not implemented yet (none remain). */
export type DeferredImageEvidenceKind = Exclude<
  ImageEvidenceKind,
  ImplementedImageEvidenceKind
>;

/** Typed stage contract shared by image matchers. */
export interface ImageEvidenceStage<TItem> {
  readonly kind: ImageEvidenceKind;
  readonly methodVersion: string;
  match(left: TItem, right: TItem): MatchEvidence | null;
}
