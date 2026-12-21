/**
 * One absolute budget for a synthesis request. This is deliberately based on
 * the slot's requested audio length, not a per-HTTP-attempt timeout: measured
 * cold start is about a minute and warm synthesis is well ahead of realtime.
 */
export const VOICE_RENDER_BASE_BUDGET_MS = 120_000;
export const VOICE_RENDER_BUDGET_MS_PER_AUDIO_SECOND = 750;

export function voiceRenderDeadlineAt(
  slotDurationSeconds: number,
  now = Date.now(),
): number {
  if (!Number.isFinite(slotDurationSeconds) || slotDurationSeconds <= 0) {
    throw new Error('slot duration must be a positive number of seconds');
  }
  return Math.ceil(
    now +
      VOICE_RENDER_BASE_BUDGET_MS +
      slotDurationSeconds * VOICE_RENDER_BUDGET_MS_PER_AUDIO_SECOND,
  );
}
