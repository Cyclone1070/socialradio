import {
  STORY_GATE_PASS_PROBABILITY,
  StoryGateDecisionFormatError,
  parseGateDecision,
} from './story-gate.schema';

describe('story gate decision schema', () => {
  it('uses only a probability threshold for the yes/no result', () => {
    expect(STORY_GATE_PASS_PROBABILITY).toBe(0.7);
    expect(parseGateDecision(0.7)).toEqual({ verdict: 'good' });
    expect(parseGateDecision(0.69)).toEqual({ verdict: 'bad' });
    expect(parseGateDecision(1)).toEqual({ verdict: 'good' });
    expect(parseGateDecision(0)).toEqual({ verdict: 'bad' });
  });

  it.each(['0.8', -0.01, 1.01, NaN, Infinity, null, undefined, { noul: 0.8 }])(
    'rejects invalid Noul answer %p',
    (value) => {
      expect(() => parseGateDecision(value)).toThrow(
        StoryGateDecisionFormatError,
      );
    },
  );
});
