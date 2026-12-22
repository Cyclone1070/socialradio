import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from './review.schema';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';
import { formatReviewHistory, formatTurns } from '../script-prompt-render';

export const CALL_IN_REVIEWER_PROMPT_VERSION = 'call-in-reviewer-v5';
export const NEWS_REVIEWER_PROMPT_VERSION = 'news-reviewer-v6';
const REVIEWER_STANDARD = `
Read the slot brief, the complete supplied story material and the script. Audit the script as a whole for quality and fitness for this slot. Use your own judgment about what is right and wrong with this script; there is no fixed checklist.

The supplied story material is a starting point, not a fence. The writer may add context, scenes, lines and detail. Do not flag an addition merely because it is absent from the material; flag contradictions or additions that feel false to the story’s voice.

Use exactly two severities:
hard_blocker: the script cannot air as written — a serious problem that makes it unusable. Describe the concrete problem in issue.
should_fix: a real quality problem that should be fixed but leaves the script usable.

For every issue, quote the exact relevant words in issue and, where useful, give the smallest helpful fix in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Report every real issue you find in the current script; earlier reviews are context only. Do not invent an issue to fill the review. If nothing is wrong, return no issues.`;

export const CALL_IN_REVIEWER_SYSTEM_PROMPT = `You are the Social Radio call-in script editor. Review this call-in script for overall quality against the slot brief and supplied story material. It is a live conversation between the hosts and the caller. Judge whether it works as that kind of show.

${REVIEWER_STANDARD}`;

export const NEWS_REVIEWER_SYSTEM_PROMPT = `You are the Social Radio news-roundup script editor. Review this single-voice news roundup for overall quality against the slot brief and supplied story material. Bob is the only allowed speaker. Judge whether it works as a news roundup.

${REVIEWER_STANDARD}`;

export function reviewerSystemPromptFor(
  kind: 'call_in' | 'news_roundup',
): string {
  return kind === 'call_in'
    ? CALL_IN_REVIEWER_SYSTEM_PROMPT
    : NEWS_REVIEWER_SYSTEM_PROMPT;
}

export function reviewerPromptVersionFor(
  kind: 'call_in' | 'news_roundup',
): string {
  return kind === 'call_in'
    ? CALL_IN_REVIEWER_PROMPT_VERSION
    : NEWS_REVIEWER_PROMPT_VERSION;
}

export function buildReviewPrompt(
  request: ScriptRequest,
  turns: ScriptTurn[],
  priorReviews: ScriptReview[],
): string {
  return [
    request.slot.kind === 'call_in'
      ? 'This is a call-in script. Audit its overall quality as a call-in.'
      : 'This is a single-voice news roundup with Bob. Audit its overall quality as a news roundup.',
    'Review this script against the slot brief and complete picked story material.',
    formatSlotBrief(request),
    `=== ALLOWED SPEAKERS ===\n${formatAllowedSpeakers(request)}`,
    formatStoryMaterials(request),
    '=== SCRIPT TO REVIEW ===',
    formatTurns(turns),
    '=== PRIOR REVIEWS ===',
    formatReviewHistory(priorReviews, request),
    'Apply the same standard every round. Earlier reviews are context only; report every issue you find in the script before you.',
  ].join('\n\n');
}
