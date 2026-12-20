import {
  REVIEW_SCHEMA_VERSION,
  ScriptReviewFormatError,
  parseScriptReview,
  unknownStoryIds,
} from './review.schema';

describe('review schema', () => {
  it('parses issues only, with three severities and no verdict or score', () => {
    const review = parseScriptReview({
      issues: [
        {
          severity: 'hard_blocker',
          issue: 'The caller line claims a fact not in the material.',
          suggestion: 'Remove the invented number.',
          storyId: 'story-1',
        },
        { severity: 'should_fix', issue: 'Tighten the sign-off.' },
        { severity: 'nitpick', issue: 'Word choice.' },
      ],
    });

    expect(review.issues.map((issue) => issue.severity)).toEqual([
      'hard_blocker',
      'should_fix',
      'nitpick',
    ]);
    expect(REVIEW_SCHEMA_VERSION).toBe('script-review-v2');
  });

  it('accepts an empty issue list', () => {
    expect(parseScriptReview({ issues: [] })).toEqual({ issues: [] });
  });

  it('rejects a verdict, score or any extra field', () => {
    for (const value of [
      { verdict: 'satisfied', issues: [] },
      { score: 90, issues: [] },
      { issues: [], extra: true },
    ]) {
      expect(() => parseScriptReview(value)).toThrow(ScriptReviewFormatError);
    }
  });

  it('rejects invalid severity, empty issue text and malformed input', () => {
    for (const value of [
      { issues: [{ severity: 'blocking', issue: 'Bad.' }] },
      { issues: [{ severity: 'nitpick', issue: '   ' }] },
      { issues: 'nope' },
      null,
      [],
    ]) {
      expect(() => parseScriptReview(value)).toThrow(ScriptReviewFormatError);
    }
  });

  it('finds story ids outside the picked set after schema parsing', () => {
    const review = parseScriptReview({
      issues: [
        { severity: 'nitpick', issue: 'One.', storyId: 'story-1' },
        { severity: 'nitpick', issue: 'Two.', storyId: 'story-other' },
      ],
    });
    expect(unknownStoryIds(review, ['story-1'])).toEqual(['story-other']);
    expect(unknownStoryIds(review, ['story-1', 'story-other'])).toEqual([]);
  });
});
