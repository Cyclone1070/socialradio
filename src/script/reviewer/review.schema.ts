import { z } from 'zod';
import { parseStructuredJson } from '../script-parser';

export const REVIEW_SCHEMA_VERSION = 'script-review-v1';
export const SCRIPT_REVIEW_VERDICTS = ['satisfied', 'needs_revision'] as const;
export const SCRIPT_REVIEW_ISSUE_SEVERITIES = [
  'blocking',
  'non_blocking',
] as const;

export const scriptReviewIssueSchema = z.object({
  severity: z.enum(SCRIPT_REVIEW_ISSUE_SEVERITIES),
  issue: z.string().trim().min(1),
  suggestion: z.string().trim().min(1).optional(),
  storyId: z.string().trim().min(1).optional(),
});

export const scriptReviewSchema = z
  .object({
    verdict: z.enum(SCRIPT_REVIEW_VERDICTS),
    score: z
      .number()
      .min(0)
      .max(100)
      .refine(Number.isFinite, 'score must be finite'),
    issues: z.array(scriptReviewIssueSchema),
  })
  .superRefine((value, ctx) => {
    const blocking = value.issues.filter(
      (issue) => issue.severity === 'blocking',
    );
    if (value.verdict === 'satisfied' && blocking.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'a satisfied verdict cannot carry blocking issues',
        path: ['verdict'],
      });
    }
    if (value.verdict === 'needs_revision' && blocking.length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'needs_revision requires at least one blocking issue',
        path: ['issues'],
      });
    }
  });

export type ScriptReviewIssue = z.infer<typeof scriptReviewIssueSchema>;
export type ScriptReview = z.infer<typeof scriptReviewSchema>;

export class ScriptReviewFormatError extends Error {
  constructor(
    message: string,
    readonly rawText?: string,
  ) {
    super(message);
    this.name = 'ScriptReviewFormatError';
  }
}

export function parseScriptReview(raw: string): ScriptReview {
  let value: unknown;
  try {
    value = parseStructuredJson(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ScriptReviewFormatError(
      `reviewer output is not valid JSON: ${message}`,
      raw,
    );
  }
  const result = scriptReviewSchema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'review'}: ${issue.message}`)
      .join('; ');
    throw new ScriptReviewFormatError(
      `reviewer output does not match schema: ${details}`,
      raw,
    );
  }
  return result.data;
}

export function blockingIssues(review: ScriptReview): ScriptReviewIssue[] {
  return review.issues.filter((issue) => issue.severity === 'blocking');
}

function blockingSignature(review: ScriptReview): string[] {
  return blockingIssues(review)
    .map((issue) => issue.issue.trim().toLowerCase())
    .sort();
}

export function sameBlockingIssues(
  first: ScriptReview,
  second: ScriptReview,
): boolean {
  const left = blockingSignature(first);
  const right = blockingSignature(second);
  return (
    left.length === right.length &&
    left.every((issue, index) => issue === right[index])
  );
}
