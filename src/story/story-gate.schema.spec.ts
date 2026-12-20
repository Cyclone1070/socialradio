import {
  STORY_GATE_BAD_REASON_CODES,
  STORY_GATE_GOOD_REASON_CODES,
  STORY_GATE_PASS_SCORE,
  STORY_GATE_REASON_CODES,
  StoryGateDecisionFormatError,
  parseGateDecision,
  storyGateDecisionSchema,
  type StoryGateDecision,
} from './story-gate.schema';

const goodDecision: StoryGateDecision = {
  verdict: 'good',
  score: 72,
  reason: 'A concrete dilemma with enough detail to carry a call-in.',
  reasonCodes: ['clear_stakes', 'concrete_details'],
};

const badDecision: StoryGateDecision = {
  verdict: 'bad',
  score: 31,
  reason: 'Thin material with no clear stakes.',
  reasonCodes: ['thin_material', 'unclear'],
};

describe('story gate decision schema', () => {
  it('pins the post-Reporter reason-code vocabularies', () => {
    expect(STORY_GATE_GOOD_REASON_CODES).toEqual([
      'clear_stakes',
      'clear_dilemma',
      'concrete_details',
      'caller_could_carry',
      'recent',
      'important',
      'clear',
      'named_publication',
      'safe_to_credit',
    ]);
    expect(STORY_GATE_BAD_REASON_CODES).toEqual([
      'outrage_bait',
      'one_line_joke',
      'rumour',
      'old_event',
      'duplicate',
      'thin_material',
      'unclear',
      'unsafe_to_credit',
    ]);
    expect(STORY_GATE_REASON_CODES).toEqual([
      ...STORY_GATE_GOOD_REASON_CODES,
      ...STORY_GATE_BAD_REASON_CODES,
    ]);
    expect(STORY_GATE_REASON_CODES).not.toContain('strong_reporter_scene');
    expect(STORY_GATE_PASS_SCORE).toBe(60);
  });

  it('accepts one good and one bad decision with their verdict vocabulary', () => {
    expect(storyGateDecisionSchema.safeParse(goodDecision).success).toBe(true);
    expect(storyGateDecisionSchema.safeParse(badDecision).success).toBe(true);
  });

  it('treats the pass score itself as good and one below it as bad', () => {
    expect(
      storyGateDecisionSchema.safeParse({ ...goodDecision, score: 60 }).success,
    ).toBe(true);
    expect(
      storyGateDecisionSchema.safeParse({ ...badDecision, score: 59 }).success,
    ).toBe(true);
  });

  it.each([
    ['a score below zero', { ...goodDecision, score: -1 }],
    ['a score above one hundred', { ...goodDecision, score: 101 }],
    ['a fractional score', { ...goodDecision, score: 72.5 }],
    ['an empty reason', { ...goodDecision, reason: '' }],
    ['a whitespace-only reason', { ...goodDecision, reason: '   ' }],
    ['an empty reason-code list', { ...goodDecision, reasonCodes: [] }],
    ['an unknown reason code', { ...goodDecision, reasonCodes: ['made_up'] }],
    ['an unknown verdict', { ...goodDecision, verdict: 'maybe' }],
    ['an extra field', { ...goodDecision, extra: true }],
    [
      'a missing reason',
      (() => {
        const rest: Record<string, unknown> = { ...goodDecision };
        delete rest.reason;
        return rest;
      })(),
    ],
  ])('rejects %s', (_name, value) => {
    expect(storyGateDecisionSchema.safeParse(value).success).toBe(false);
  });

  it('rejects a good score on a bad verdict and a bad score on a good verdict', () => {
    expect(
      storyGateDecisionSchema.safeParse({ ...badDecision, score: 60 }).success,
    ).toBe(false);
    expect(
      storyGateDecisionSchema.safeParse({ ...goodDecision, score: 59 }).success,
    ).toBe(false);
  });

  it('rejects a reason code from the other verdict vocabulary', () => {
    expect(
      storyGateDecisionSchema.safeParse({
        ...goodDecision,
        reasonCodes: ['outrage_bait'],
      }).success,
    ).toBe(false);
    expect(
      storyGateDecisionSchema.safeParse({
        ...badDecision,
        reasonCodes: ['clear_stakes'],
      }).success,
    ).toBe(false);
  });

  it('has no Reporter field or Reporter reason code left', () => {
    expect(
      storyGateDecisionSchema.safeParse({
        ...goodDecision,
        reporterSuitable: true,
      }).success,
    ).toBe(false);
    expect(
      storyGateDecisionSchema.safeParse({
        ...goodDecision,
        reasonCodes: ['strong_reporter_scene'],
      }).success,
    ).toBe(false);
  });

  it('parses a valid decision to its exact value and throws one format error otherwise', () => {
    expect(parseGateDecision(goodDecision)).toEqual(goodDecision);
    expect(parseGateDecision(badDecision)).toEqual(badDecision);

    expect(() => parseGateDecision({ ...goodDecision, score: 59 })).toThrow(
      StoryGateDecisionFormatError,
    );
    expect(() =>
      parseGateDecision({ ...goodDecision, reasonCodes: [] }),
    ).toThrow(StoryGateDecisionFormatError);
    expect(() =>
      parseGateDecision({ ...badDecision, reasonCodes: ['clear_stakes'] }),
    ).toThrow(StoryGateDecisionFormatError);
  });
});
