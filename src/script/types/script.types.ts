import type { StoryKind, StoryMaterial } from '../../story/types/story.types';
import type { Script, ScriptTurn } from './script.schema';
import type { ScriptReviewIssue } from '../reviewer/review.schema';

export * from './script.schema';

/** One slot's writer brief, with scalar fields so no channel type crosses. */
export interface ScriptSlotBrief {
  id: string;
  kind: StoryKind;
  durationSeconds: number;
  focus?: string;
}

/**
 * Everything a writer and reviewer may see for one slot attempt. Only the
 * picked stories are present; unrelated stories never enter the request.
 */
export interface ScriptRequest {
  slot: ScriptSlotBrief;
  stories: StoryMaterial[];
  continuityDirective?: string;
}

/**
 * A script that cannot be aired: either hard validation failed or the
 * reviewer loop ended with an unresolved hard blocker. Callers decide whether
 * to pool or hold stories; storyIds are the picked stories that carried it.
 */
export interface ScriptRejection {
  cause: 'hard_validation' | 'review_hard_blocker';
  reason: string;
  slotId: string;
  storyIds: string[];
  /** Present when the final review names one picked story as the cause. */
  storyId?: string;
}

export type ScriptOutcome =
  | { kind: 'ready'; script: Script; remainingIssues: ScriptReviewIssue[] }
  | { kind: 'rejected'; rejection: ScriptRejection };

export type ScriptRunErrorCause = 'provider' | 'reviewer_format' | 'guardrail';

/** The run did not reach a content verdict. Never use this as a rejection. */
export class ScriptRunError extends Error {
  /** Branching category; the underlying error stays in standard Error.cause. */
  readonly category: ScriptRunErrorCause;

  constructor(
    message: string,
    category: ScriptRunErrorCause,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ScriptRunError';
    this.category = category;
  }
}

export class ScriptRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScriptRequestError';
  }
}

export type { Script, ScriptTurn };
