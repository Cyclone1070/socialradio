import type { ScriptRequest, ScriptTurn } from './types/script.types';
import type { ScriptReview, ScriptReviewIssue } from './reviewer/review.schema';

export function formatTurns(turns: readonly ScriptTurn[]): string {
  return turns
    .map((turn) => {
      const pace = turn.delivery.pace ? `, pace ${turn.delivery.pace}` : '';
      return `${turn.speaker} (style ${turn.delivery.style}${pace}): ${turn.text}`;
    })
    .join('\n');
}

function storyName(
  issue: ScriptReviewIssue,
  request: ScriptRequest,
): string | undefined {
  if (issue.storyId === undefined) return undefined;
  return request.stories.find((story) => story.id === issue.storyId)?.title;
}

const SEVERITY_SECTIONS: Array<{
  severity: ScriptReviewIssue['severity'];
  heading: string;
}> = [
  { severity: 'hard_blocker', heading: 'Hard blockers — must fix' },
  { severity: 'should_fix', heading: 'Should fix' },
  { severity: 'nitpick', heading: 'Nitpicks' },
];

function formatFindings(
  review: ScriptReview,
  request: ScriptRequest,
): string[] {
  if (review.issues.length === 0) return ['No findings.'];
  const lines: string[] = [];
  for (const section of SEVERITY_SECTIONS) {
    const issues = review.issues.filter(
      (issue) => issue.severity === section.severity,
    );
    if (issues.length === 0) continue;
    lines.push(`### ${section.heading}`);
    for (const issue of issues) {
      lines.push(`- ${issue.issue}`);
      if (issue.suggestion !== undefined) {
        lines.push(`  Suggestion: ${issue.suggestion}`);
      }
      const name = storyName(issue, request);
      if (name !== undefined) lines.push(`  Story: ${name}`);
    }
  }
  return lines;
}

/** Reviewer findings for the writer: readable Markdown with the draft above it. */
export function formatRevisionBrief(
  review: ScriptReview,
  request: ScriptRequest,
  draft: readonly ScriptTurn[],
): string {
  return [
    '=== CURRENT DRAFT ===',
    formatTurns(draft),
    '=== REVISION BRIEF ===',
    ...formatFindings(review, request),
  ].join('\n');
}

/** Earlier reviewer findings for the next reviewer: readable, numbered, not JSON. */
export function formatReviewHistory(
  reviews: readonly ScriptReview[],
  request: ScriptRequest,
): string {
  if (reviews.length === 0) return 'No prior reviews.';
  const lines: string[] = [];
  reviews.forEach((review, index) => {
    if (index > 0) lines.push('');
    lines.push(`## Review ${index + 1}`);
    lines.push(...formatFindings(review, request));
  });
  return lines.join('\n');
}
