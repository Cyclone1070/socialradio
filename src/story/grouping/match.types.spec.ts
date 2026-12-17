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

  it('keeps only exact image and gallery-order evidence implemented', () => {
    expect(IMPLEMENTED_IMAGE_EVIDENCE_KINDS).toEqual([
      'exact-sha256',
      'gallery-order',
    ]);
    expect(IMAGE_EVIDENCE_KINDS).toEqual([
      'exact-sha256',
      'gallery-order',
      'perceptual-hash',
      'ocr-text',
      'local-features',
    ]);
  });

  it('types future perceptual, OCR and local-feature evidence as deferred', () => {
    const deferred: readonly DeferredImageEvidenceKind[] = [
      'perceptual-hash',
      'ocr-text',
      'local-features',
    ];
    const justDeferred = deferred satisfies readonly ImageEvidenceKind[];
    expect(justDeferred).toHaveLength(3);
  });

  it('exposes a typed stage contract future image matchers can implement', () => {
    const kind: ImageEvidenceStage<string>['kind'] = 'perceptual-hash';
    expect(kind).toBe('perceptual-hash');
  });
});
