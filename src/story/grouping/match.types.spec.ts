import { GROUPING_CONSTANTS } from './constants';
import {
  GROUPING_METHODS,
  GROUPING_METHOD_VERSION,
  IMAGE_EVIDENCE_KINDS,
  IMPLEMENTED_IMAGE_EVIDENCE_KINDS,
  type DeferredImageEvidenceKind,
  type GroupingMethod,
  type ImageEvidenceKind,
  type ImageEvidenceStage,
} from './match.types';

describe('match types', () => {
  it('lists the four locked grouping methods', () => {
    expect(GROUPING_METHODS).toEqual(['exact', 'minhash', 'simhash', 'image']);
    const methods: readonly GroupingMethod[] = GROUPING_METHODS;
    expect(methods).toHaveLength(4);
  });

  it('uses the grouping constants version as the method version', () => {
    expect(GROUPING_METHOD_VERSION).toBe(GROUPING_CONSTANTS.version);
  });

  it('marks exact, gallery-order, perceptual, OCR text and local-feature evidence implemented', () => {
    expect(IMPLEMENTED_IMAGE_EVIDENCE_KINDS).toEqual([
      'exact-sha256',
      'gallery-order',
      'perceptual-hash',
      'ocr-text',
      'local-features',
    ]);
    expect(IMAGE_EVIDENCE_KINDS).toEqual([
      'exact-sha256',
      'gallery-order',
      'perceptual-hash',
      'ocr-text',
      'local-features',
    ]);
  });

  it('keeps no image evidence kinds deferred now that local features are implemented', () => {
    const deferred: readonly DeferredImageEvidenceKind[] = [];
    const justDeferred = deferred satisfies readonly ImageEvidenceKind[];
    expect(justDeferred).toHaveLength(0);
  });

  it('exposes a typed stage contract future image matchers can implement', () => {
    const kind: ImageEvidenceStage<string>['kind'] = 'perceptual-hash';
    expect(kind).toBe('perceptual-hash');
  });
});
