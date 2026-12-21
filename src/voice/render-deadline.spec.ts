import {
  VOICE_RENDER_BASE_BUDGET_MS,
  VOICE_RENDER_BUDGET_MS_PER_AUDIO_SECOND,
  voiceRenderDeadlineAt,
} from './render-deadline';

describe('voiceRenderDeadlineAt', () => {
  it('uses one absolute deadline based on the slot length plus a fixed budget', () => {
    expect(voiceRenderDeadlineAt(900, 10_000)).toBe(
      10_000 +
        VOICE_RENDER_BASE_BUDGET_MS +
        900 * VOICE_RENDER_BUDGET_MS_PER_AUDIO_SECOND,
    );
  });

  it('rejects a non-positive or non-finite slot length', () => {
    expect(() => voiceRenderDeadlineAt(0)).toThrow(/positive/);
    expect(() => voiceRenderDeadlineAt(Number.NaN)).toThrow(/positive/);
  });
});
