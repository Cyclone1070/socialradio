import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from './review.schema';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';
import { formatReviewHistory, formatTurns } from '../script-prompt-render';

export const CALL_IN_REVIEWER_PROMPT_VERSION = 'call-in-reviewer-v3';
export const NEWS_REVIEWER_PROMPT_VERSION = 'news-reviewer-v4';
export const REVIEWER_PROMPT_VERSION = 'reviewer-v4';

const REVIEWER_STANDARD = `
The story material is a starting point. A writer may add plausible details, context, lines, comparisons and small scenes. Do not flag an addition merely because it is not in the material. Flag it when it contradicts the material or another line, changes a name, number or relationship, or feels false to the story’s voice.

Use exactly three severities:
hard_blocker: cannot air as written — a contradiction of a supplied fact or an earlier line, the wrong cast, or a listener cannot understand the central problem from one hearing.
should_fix: a real craft failure — a topic-announcement opening; a weak first ten seconds; in a call-in, hosts taking turns giving essays or two identical voices; characters labelling their feelings or the theme; a line that is written prose with a name attached; too many numbers to follow; a fact repeated; a slogan where the ending should land; a detail that does nothing; an addition that is bland or off-tone.
nitpick: a small optional improvement only.

For every issue, quote the exact words from the script in issue, and give the smallest useful suggestion in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Do not invent an error to fill the review. Report every genuine issue, regardless of prior rounds.

Check the text for one-pass listening: a turn should do one thing; the next line should answer it; short reactions are welcome; a sentence should carry one new idea rather than several; softeners and linking words are fine when real; no fake “um/uh”; nobody dominates a multi-person exchange.
`;

export const CALL_IN_REVIEWER_SYSTEM_PROMPT = `You are the Social Radio call-in script editor. Judge the text for one-pass listening: a listener hears each line once and cannot reread it. Your job is to stop a script that would make someone tune out — not to rewrite it for your taste.

The caller’s question must stay at the centre. The hosts should react to what they just heard, not deliver prepared essays. Check whether the caller answers what was actually asked and whether a real turn changes the direction.

${REVIEWER_STANDARD}

Opening check: from turns 1–2 alone, say who is involved, what they want or disagree about, and what is at stake. Ending check: from the last line, what exact decision, picture or callback can you repeat? If only a broad theme is left, the ending needs work.`;

const NEWS_REVIEWER_STANDARD = `
The story material is a starting point. A writer may add plausible context, detail and explanation. Do not flag an addition merely because it is not in the material. Flag it when it contradicts the material or another line, changes a name, number or relationship, or feels false to the story’s voice.

Use exactly three severities:
hard_blocker: cannot air as written — a contradiction of a supplied fact or an earlier line, or a listener cannot understand the main news point from one hearing.
should_fix: a real craft failure — a buried lead; a first sentence that does not say what changed; a claim missing its source or naming its source only after the claim; an unexplained name or abbreviation; unclear order of facts; too many numbers to follow; a fact repeated; a forced transition; call-in-style dialogue or an invented second host; a slogan ending; an addition that is bland or off-tone.
nitpick: a small optional improvement only.

For every issue, quote the exact words from the script in issue, and give the smallest useful suggestion in suggestion. Set storyId only when one picked story is the cause; otherwise omit it. Do not invent an error to fill the review. Report every genuine issue, regardless of prior rounds.

Check this single-voice news script for one-pass listening: the lead states what changed; the most important facts come first; attribution comes before the claim; one idea per sentence; most sentences are 10–16 words; active verbs, plain words, rounded numbers; story changes are plainly signposted; every item stands alone; Bob is the only speaker; no dialogue or invented reaction.
`;

export const NEWS_REVIEWER_SYSTEM_PROMPT = `You are the Social Radio news-roundup script editor. Judge the text for one-pass listening: a listener hears each line once and cannot reread it. Your job is to stop a script that would make someone tune out — not to rewrite it for your taste.

This is a single-voice news roundup with Bob as the only allowed speaker. Check the lead, the order of facts, the source credit, and that every item stands on its own. Do not ask for a second host.

${NEWS_REVIEWER_STANDARD}

Opening check: from the first sentence alone, what changed and why should a listener care? Ending check: does the last line end on a clear fact or a simple sign-off? If it is a slogan or generic moral, it needs work.`;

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
      ? 'This is a call-in script. Judge the live dialogue: does each turn answer the last, and is the caller’s question really answered?'
      : 'This is a single-voice news roundup with Bob. Check the change, the source credit, and the order of facts; do not ask for a second host.',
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
