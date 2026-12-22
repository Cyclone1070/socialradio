import { z } from 'zod';

export const QUALITY_VERDICTS = ['good', 'bad'] as const;
export type QualityVerdict = (typeof QUALITY_VERDICTS)[number];

/** Legacy reason-code vocabulary kept for old stored rows; the Jev gate does not emit these. */
export const STORY_GATE_GOOD_REASON_CODES = [
  'clear_stakes',
  'clear_dilemma',
  'concrete_details',
  'caller_could_carry',
  'recent',
  'important',
  'clear',
  'named_publication',
  'safe_to_credit',
] as const;

/** Legacy reason-code vocabulary kept for old stored rows; the Jev gate does not emit these. */
export const STORY_GATE_BAD_REASON_CODES = [
  'outrage_bait',
  'one_line_joke',
  'rumour',
  'old_event',
  'duplicate',
  'thin_material',
  'unclear',
  'unsafe_to_credit',
] as const;

export const STORY_GATE_REASON_CODES = [
  ...STORY_GATE_GOOD_REASON_CODES,
  ...STORY_GATE_BAD_REASON_CODES,
] as const;

export type StoryGateGoodReasonCode =
  (typeof STORY_GATE_GOOD_REASON_CODES)[number];
export type StoryGateBadReasonCode =
  (typeof STORY_GATE_BAD_REASON_CODES)[number];
export type StoryGateReasonCode = (typeof STORY_GATE_REASON_CODES)[number];

export const STORY_GATE_PASS_PROBABILITY = 0.7;

/** The gate answer is a single verdict; score, reasons and the old reason codes are gone. */
export interface StoryGateDecision {
  verdict: QualityVerdict;
}

/** One format failure for an invalid Noul answer. */
export class StoryGateDecisionFormatError extends Error {
  constructor(message: string) {
    super('Invalid story gate decision: ' + message);
    this.name = 'StoryGateDecisionFormatError';
  }
}

const noulSchema = z.number().min(0).max(1);

/**
 * Turn Jev's Noul probability into the only gate output we need: yes or no.
 * A Noul above the threshold is good; everything else is bad.
 */
export function parseGateDecision(value: unknown): StoryGateDecision {
  const parsed = noulSchema.safeParse(value);
  if (!parsed.success) {
    throw new StoryGateDecisionFormatError(z.prettifyError(parsed.error));
  }
  return {
    verdict: parsed.data >= STORY_GATE_PASS_PROBABILITY ? 'good' : 'bad',
  };
}
