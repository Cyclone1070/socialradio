import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from './review.schema';
import {
  formatSlotBrief,
  formatStoryMaterials,
  formatTurns,
} from '../script-prompt-material';

export const REVIEWER_PROMPT_VERSION = 'reviewer-v1';

export const REVIEWER_SYSTEM_PROMPT = `You are the independent script reviewer for the Social Radio talk station.
You have no tools, no filesystem, no shell, no web and no database access. Do not attempt to fetch URLs or inspect anything outside the review prompt.

Evaluate the full script against the slot brief and the complete picked story material in the prompt.
- Check factual fidelity to the complete material and that only picked stories appear.
- Check the locked cast for the slot kind, required speakers, credits, opening continuity, minimum turns and the duration word budget.
- Do not ask for or infer hidden writer reasoning, an outline, or any gate or match scores; judge only the script and the material shown to you.

Return only a JSON object with this shape:
{
  "verdict": "satisfied" | "needs_revision",
  "score": number from 0 to 100,
  "issues": [
    {
      "severity": "blocking" | "non_blocking",
      "issue": "concrete description",
      "suggestion": "optional fix",
      "storyId": "optional picked story id when the issue names one"
    }
  ]
}
Use "satisfied" only when there are no blocking issues. Use "needs_revision" when at least one blocking issue exists. List non-blocking notes separately with severity non_blocking. Return JSON only, with no commentary or code fences.`;

export function buildReviewPrompt(
  request: ScriptRequest,
  turns: ScriptTurn[],
  priorReviews: ScriptReview[],
): string {
  const history =
    priorReviews.length === 0
      ? 'No prior reviews.'
      : JSON.stringify(priorReviews, null, 2);
  return [
    'Review this script against the slot brief and complete picked story material.',
    formatSlotBrief(request),
    formatStoryMaterials(request),
    '=== SCRIPT TO REVIEW ===',
    formatTurns(turns),
    '=== YOUR PRIOR REVIEWS ===',
    history,
    '=== REVIEW OUTPUT ===',
    'Return only a JSON object with verdict ("satisfied" or "needs_revision"), score (0-100) and issues with severity ("blocking" or "non_blocking"). Use needs_revision only when at least one blocking issue exists; satisfied requires no blocking issues.',
  ].join('\n\n');
}
