import type { StoryKind } from './types/story.types';

/**
 * Initial lifecycle constants. They are exported estimates for calibration,
 * not per-channel settings; LLD §4.4 owns the values.
 */
export const STORY_LOOKBACK_HOURS = 72;
export const STORY_COOLDOWN_HOURS = 72;
export const STORY_RETENTION_DAYS = 14;
export const STORY_RAW_WINDOW_DAYS = 7;
export const STORY_USE_BY_HOURS: Record<StoryKind, number> = {
  news_roundup: 48,
  call_in: 168,
};

export const STORY_GATE_RETRY_BASE_SECONDS = 60;
export const STORY_GATE_RETRY_MAX_SECONDS = 15 * 60;

/** Exponential gate backoff: 60s, 120s, 240s, 480s, then the 15m cap. */
export function storyGateRetryDelaySeconds(attempts: number): number {
  const failures = Number.isFinite(attempts) ? Math.max(1, attempts) : 1;
  return Math.min(
    STORY_GATE_RETRY_MAX_SECONDS,
    STORY_GATE_RETRY_BASE_SECONDS * 2 ** (failures - 1),
  );
}
