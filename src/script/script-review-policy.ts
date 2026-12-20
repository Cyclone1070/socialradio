import type { ScriptReview, ScriptReviewIssue } from './reviewer/review.schema';

export type ReviewAction =
  | { kind: 'accept'; remainingIssues: ScriptReviewIssue[] }
  | { kind: 'rewrite'; issues: ScriptReviewIssue[] }
  | { kind: 'reject'; issues: ScriptReviewIssue[] };

/**
 * The whole consequence of a review for one round. No model, clock or storage
 * participates: the loop supplies the round number and acts on the result.
 */
export function decideAfterReview(
  review: ScriptReview,
  round: number,
  maxRounds = 3,
): ReviewAction {
  if (!Number.isInteger(round) || round < 1 || round > maxRounds) {
    throw new RangeError(
      `review round must be an integer between 1 and ${maxRounds}, got ${round}`,
    );
  }
  if (maxRounds < 1) {
    throw new RangeError('maxRounds must be at least 1');
  }
  if (round < maxRounds) {
    const needsRevision = review.issues.some(
      (issue) =>
        issue.severity === 'hard_blocker' || issue.severity === 'should_fix',
    );
    return needsRevision
      ? { kind: 'rewrite', issues: review.issues }
      : { kind: 'accept', remainingIssues: review.issues };
  }
  const blocking = review.issues.some(
    (issue) => issue.severity === 'hard_blocker',
  );
  return blocking
    ? { kind: 'reject', issues: review.issues }
    : { kind: 'accept', remainingIssues: review.issues };
}
