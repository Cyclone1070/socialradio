import {
  REVIEW_SCHEMA_VERSION,
  ScriptReviewFormatError,
  blockingIssues,
  parseScriptReview,
  sameBlockingIssues,
} from './review.schema';

describe('review schema', () => {
  it('parses a satisfied review from fenced JSON', () => {
    const review = parseScriptReview(
      '```json\n' +
        JSON.stringify({ verdict: 'satisfied', score: 92, issues: [] }) +
        '\n```',
    );

    expect(review.verdict).toBe('satisfied');
    expect(review.score).toBe(92);
    expect(REVIEW_SCHEMA_VERSION).toBe('script-review-v1');
  });

  it('parses blocking and non-blocking issues with severity', () => {
    const review = parseScriptReview(
      JSON.stringify({
        verdict: 'needs_revision',
        score: 55,
        issues: [
          {
            severity: 'blocking',
            issue: 'Reporter line claims a fact not in the material.',
            suggestion: 'Remove the invented number.',
            storyId: 'story-1',
          },
          { severity: 'non_blocking', issue: 'Tighten the sign-off.' },
        ],
      }),
    );

    expect(blockingIssues(review)).toHaveLength(1);
    expect(blockingIssues(review)[0].issue).toContain('Reporter line');
  });

  it('rejects a satisfied verdict that still has blocking issues', () => {
    expect(() =>
      parseScriptReview(
        JSON.stringify({
          verdict: 'satisfied',
          score: 80,
          issues: [{ severity: 'blocking', issue: 'Something is wrong.' }],
        }),
      ),
    ).toThrow(ScriptReviewFormatError);
  });

  it('rejects needs_revision without blocking issues', () => {
    expect(() =>
      parseScriptReview(
        JSON.stringify({
          verdict: 'needs_revision',
          score: 80,
          issues: [{ severity: 'non_blocking', issue: 'Minor style note.' }],
        }),
      ),
    ).toThrow(ScriptReviewFormatError);
  });

  it('rejects invalid severity, score and missing fields', () => {
    for (const value of [
      { verdict: 'ok', score: 80, issues: [] },
      { verdict: 'satisfied', score: 101, issues: [] },
      {
        verdict: 'needs_revision',
        score: 50,
        issues: [{ severity: 'major', issue: 'Bad.' }],
      },
      { verdict: 'satisfied', issues: [] },
    ]) {
      expect(() => parseScriptReview(JSON.stringify(value))).toThrow(
        ScriptReviewFormatError,
      );
    }
  });

  it('rejects malformed JSON as a format error', () => {
    expect(() => parseScriptReview('not json')).toThrow(
      ScriptReviewFormatError,
    );
  });

  it('compares blocking issue sets for stall detection', () => {
    const base = {
      verdict: 'needs_revision' as const,
      score: 50,
      issues: [{ severity: 'blocking' as const, issue: 'Fix credit.' }],
    };
    const same = parseScriptReview(JSON.stringify(base));
    const reordered = parseScriptReview(
      JSON.stringify({
        ...base,
        issues: [
          { severity: 'non_blocking', issue: 'Style.' },
          { severity: 'blocking', issue: ' Fix credit. ' },
        ],
      }),
    );
    const changed = parseScriptReview(
      JSON.stringify({
        verdict: 'needs_revision',
        score: 50,
        issues: [{ severity: 'blocking', issue: 'Remove invented detail.' }],
      }),
    );

    expect(sameBlockingIssues(same, reordered)).toBe(true);
    expect(sameBlockingIssues(same, changed)).toBe(false);
  });
});
