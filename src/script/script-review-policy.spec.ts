import type { ScriptReview, ScriptReviewIssue } from './reviewer/review.schema';
import { decideAfterReview } from './script-review-policy';

function issue(severity: ScriptReviewIssue['severity']): ScriptReviewIssue {
  return { severity, issue: 'A concrete finding.' };
}

function review(...severities: ScriptReviewIssue['severity'][]): ScriptReview {
  return { issues: severities.map(issue) };
}

describe('decideAfterReview', () => {
  it('accepts when the only findings are nitpicks and returns them as remaining', () => {
    expect(decideAfterReview(review('nitpick'), 1)).toEqual({
      kind: 'accept',
      remainingIssues: review('nitpick').issues,
    });
  });

  it('rewrites on a should_fix or hard_blocker before the last round', () => {
    expect(decideAfterReview(review('should_fix'), 1).kind).toBe('rewrite');
    expect(decideAfterReview(review('hard_blocker'), 2).kind).toBe('rewrite');
  });

  it('accepts an issue-free review immediately', () => {
    expect(decideAfterReview(review(), 1)).toEqual({
      kind: 'accept',
      remainingIssues: [],
    });
  });

  it('on the last round rejects only for a hard blocker and otherwise accepts with remaining issues', () => {
    expect(decideAfterReview(review('hard_blocker', 'nitpick'), 3).kind).toBe(
      'reject',
    );
    expect(decideAfterReview(review('should_fix', 'nitpick'), 3).kind).toBe(
      'accept',
    );
    expect(decideAfterReview(review('should_fix'), 3)).toEqual({
      kind: 'accept',
      remainingIssues: review('should_fix').issues,
    });
  });

  it('honours a supplied maximum round and rejects an out-of-range round', () => {
    expect(decideAfterReview(review('hard_blocker'), 2, 2).kind).toBe('reject');
    expect(() => decideAfterReview(review(), 0)).toThrow();
    expect(() => decideAfterReview(review(), 4)).toThrow();
  });
});
