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
 * Image evidence kinds in the locked grouping pipeline. Only exact stored
 * SHA-256 identity and gallery order are implemented now. Perceptual hashes,
 * OCR text and local features remain typed extension points for later
 * calibrated stages; no fake evidence is produced for them.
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
] as const satisfies readonly ImageEvidenceKind[];
export type ImplementedImageEvidenceKind =
  (typeof IMPLEMENTED_IMAGE_EVIDENCE_KINDS)[number];

/** Image stages reserved for later work, deliberately not implemented yet. */
export type DeferredImageEvidenceKind = Exclude<
  ImageEvidenceKind,
  ImplementedImageEvidenceKind
>;

/** Extension point for future perceptual, OCR or local-feature matchers. */
export interface ImageEvidenceStage<TItem> {
  readonly kind: ImageEvidenceKind;
  readonly methodVersion: string;
  match(left: TItem, right: TItem): MatchEvidence | null;
}
