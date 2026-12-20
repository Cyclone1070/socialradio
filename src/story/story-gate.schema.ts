import { z } from 'zod';

/** Initial calibration from the design; a calibration constant, not a setting. */
export const STORY_GATE_PASS_SCORE = 60;

export const QUALITY_VERDICTS = ['good', 'bad'] as const;
export type QualityVerdict = (typeof QUALITY_VERDICTS)[number];

/** The reasons a good gate answer may give. */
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

/** The reasons a bad gate answer may give. */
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

const scoreSchema = z.number().int().min(0).max(100);
const reasonSchema = z.string().trim().min(1);

const goodDecisionSchema = z.strictObject({
  verdict: z.literal('good'),
  score: scoreSchema,
  reason: reasonSchema,
  reasonCodes: z.array(z.enum(STORY_GATE_GOOD_REASON_CODES)).min(1),
});

const badDecisionSchema = z.strictObject({
  verdict: z.literal('bad'),
  score: scoreSchema,
  reason: reasonSchema,
  reasonCodes: z.array(z.enum(STORY_GATE_BAD_REASON_CODES)).min(1),
});

/**
 * One gate answer, discriminated by verdict. The shape and each verdict's
 * vocabulary are Zod's work; the score boundary is the cross-field check in
 * parseGateDecision, mirrored into the schema sent to the model.
 */
const gateDecisionShapeSchema = z.discriminatedUnion('verdict', [
  goodDecisionSchema,
  badDecisionSchema,
]);

export type StoryGateDecision = z.infer<typeof gateDecisionShapeSchema>;
export type GoodDecision = Extract<StoryGateDecision, { verdict: 'good' }>;
export type BadDecision = Extract<StoryGateDecision, { verdict: 'bad' }>;

/** One format failure for every invalid gate answer: shape, vocabulary or boundary. */
export class StoryGateDecisionFormatError extends Error {
  constructor(message: string) {
    super('Invalid story gate decision: ' + message);
    this.name = 'StoryGateDecisionFormatError';
  }
}

/** Parse the untrusted model answer once, then trust the returned decision. */
export function parseGateDecision(value: unknown): StoryGateDecision {
  const parsed = gateDecisionShapeSchema.safeParse(value);
  if (!parsed.success) {
    throw new StoryGateDecisionFormatError(z.prettifyError(parsed.error));
  }
  const decision = parsed.data;
  if (
    (decision.verdict === 'good') !==
    decision.score >= STORY_GATE_PASS_SCORE
  ) {
    throw new StoryGateDecisionFormatError(
      'score must be at least ' +
        STORY_GATE_PASS_SCORE +
        ' for a good verdict and below it for a bad verdict',
    );
  }
  return decision;
}

/**
 * The schema handed to the gate client. It is the same decision shape plus
 * the cross-field parse, so an inconsistent answer becomes a format failure
 * that the client can retry once instead of trusting a partly valid answer.
 */
export const storyGateDecisionSchema = gateDecisionShapeSchema.superRefine(
  (decision, ctx) => {
    try {
      parseGateDecision(decision);
    } catch (error) {
      if (!(error instanceof StoryGateDecisionFormatError)) throw error;
      ctx.addIssue({ code: 'custom', message: error.message });
    }
  },
);
