import { z } from 'zod';

export const QUALITY_VERDICTS = ['good', 'bad'] as const;
export type QualityVerdict = (typeof QUALITY_VERDICTS)[number];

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
