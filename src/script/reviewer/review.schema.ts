import { z } from 'zod';

export const REVIEW_SCHEMA_VERSION = 'script-review-v2';
export const REVIEW_SEVERITIES = [
  'hard_blocker',
  'should_fix',
  'nitpick',
] as const;

export const scriptReviewIssueSchema = z.strictObject({
  severity: z.enum(REVIEW_SEVERITIES),
  issue: z.string().trim().min(1),
  suggestion: z.string().trim().min(1).optional(),
  storyId: z.string().trim().min(1).optional(),
});

export const scriptReviewSchema = z.strictObject({
  issues: z.array(scriptReviewIssueSchema),
});

export type ScriptReviewIssue = z.infer<typeof scriptReviewIssueSchema>;
export type ScriptReview = z.infer<typeof scriptReviewSchema>;

export function unknownStoryIds(
  review: ScriptReview,
  pickedStoryIds: readonly string[],
): string[] {
  const picked = new Set(pickedStoryIds);
  const seen = new Set<string>();
  for (const issue of review.issues) {
    if (issue.storyId !== undefined && !picked.has(issue.storyId)) {
      seen.add(issue.storyId);
    }
  }
  return [...seen];
}

export class ScriptReviewFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScriptReviewFormatError';
  }
}

export function parseScriptReview(value: unknown): ScriptReview {
  const result = scriptReviewSchema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'review'}: ${issue.message}`)
      .join('; ');
    throw new ScriptReviewFormatError(
      `reviewer output does not match schema: ${details}`,
    );
  }
  return result.data;
}
