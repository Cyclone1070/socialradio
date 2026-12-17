import {
  STORY_COOLDOWN_HOURS,
  STORY_GATE_RETRY_BASE_SECONDS,
  STORY_GATE_RETRY_MAX_SECONDS,
  STORY_LOOKBACK_HOURS,
  STORY_RAW_WINDOW_DAYS,
  STORY_RETENTION_DAYS,
  STORY_USE_BY_HOURS,
  storyGateRetryDelaySeconds,
} from './story.constants';

describe('story constants', () => {
  it('keeps the freshness windows aligned with the design table', () => {
    expect(STORY_USE_BY_HOURS.news_roundup).toBe(48);
    expect(STORY_USE_BY_HOURS.call_in).toBe(168);
    expect(STORY_LOOKBACK_HOURS).toBe(72);
    expect(STORY_COOLDOWN_HOURS).toBe(72);
    expect(STORY_RETENTION_DAYS).toBe(14);
    expect(STORY_RAW_WINDOW_DAYS).toBe(7);
  });

  it('doubles the gate retry delay up to the cap', () => {
    expect(storyGateRetryDelaySeconds(1)).toBe(STORY_GATE_RETRY_BASE_SECONDS);
    expect(storyGateRetryDelaySeconds(2)).toBe(120);
    expect(storyGateRetryDelaySeconds(3)).toBe(240);
    expect(storyGateRetryDelaySeconds(4)).toBe(480);
    expect(storyGateRetryDelaySeconds(5)).toBe(900);
    expect(storyGateRetryDelaySeconds(50)).toBe(STORY_GATE_RETRY_MAX_SECONDS);
  });
});
