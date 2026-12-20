import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from './review.schema';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';
import { formatReviewHistory, formatTurns } from '../script-prompt-render';

export const REVIEWER_PROMPT_VERSION = 'reviewer-v2';

export const REVIEWER_SYSTEM_PROMPT = `You are the Social Radio script reviewer. Review the supplied script against the supplied slot brief and story material. Report every issue you find.

hard_blocker: the script cannot be aired as it stands for a fundamental usability reason. Use this rarely; if unsure, do not use it.
should_fix: a real problem that should be corrected, but the script remains usable.
nitpick: an optional improvement.`;

export function buildReviewPrompt(
  request: ScriptRequest,
  turns: ScriptTurn[],
  priorReviews: ScriptReview[],
): string {
  return [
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
