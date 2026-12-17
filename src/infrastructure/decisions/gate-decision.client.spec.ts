import {
  gateDecisionResponseSchema,
  gateDecisionResponseSchemaFor,
} from './gate-decision.client';

const validDecision = {
  verdict: 'good' as const,
  score: 72,
  reasonCodes: ['clear_stakes'],
  reason: 'A concrete dilemma with enough detail to carry a call-in.',
  reporterSuitable: false,
};

describe('gate decision contract', () => {
  it('accepts a well-formed gate decision', () => {
    expect(gateDecisionResponseSchema.safeParse(validDecision)).toEqual({
      success: true,
      data: validDecision,
    });
  });

  it.each([
    ['unknown verdict', { verdict: 'maybe' }],
    ['score below zero', { score: -1 }],
    ['score above one hundred', { score: 101 }],
    ['fractional score', { score: 72.5 }],
    ['empty reason', { reason: '' }],
    ['empty reason code', { reasonCodes: [''] }],
  ])('rejects %s', (_name, change) => {
    expect(
      gateDecisionResponseSchema.safeParse({ ...validDecision, ...change })
        .success,
    ).toBe(false);
  });

  it('rejects a verdict that disagrees with the pass score', () => {
    const schema = gateDecisionResponseSchemaFor({
      passScore: 60,
      reasonCodes: ['clear_stakes'],
    });

    expect(
      schema.safeParse({ ...validDecision, verdict: 'bad', score: 72 }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ ...validDecision, verdict: 'good', score: 59 })
        .success,
    ).toBe(false);
  });

  it('treats the pass score itself as good', () => {
    const schema = gateDecisionResponseSchemaFor({
      passScore: 60,
      reasonCodes: ['clear_stakes'],
    });

    expect(schema.safeParse({ ...validDecision, score: 60 }).success).toBe(
      true,
    );
  });

  it('rejects a gate decision containing an unknown reason code', () => {
    const schema = gateDecisionResponseSchemaFor({
      passScore: 60,
      reasonCodes: ['clear_stakes'],
    });

    expect(
      schema.safeParse({
        ...validDecision,
        reasonCodes: ['clear_stakes', 'made_up'],
      }).success,
    ).toBe(false);
  });
});
