import { Optional } from '@nestjs/common';
import type { ZodType } from 'zod';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { ModelImageLoader } from '../infrastructure/llm/model-image-loader.service';
import type { ModelImageInput } from '../infrastructure/llm/model-image-input';
import {
  ScriptModel,
  ScriptModelFormatError,
  type ScriptModelReply,
  type ScriptModelUsage,
} from '../infrastructure/llm/script-model';
import { storyImagePaths } from '../story/stored-story-images';
import {
  buildOutlinePrompt,
  buildScriptPrompt,
  type WriterRepairNote,
  CALL_IN_OUTLINE_PROMPT_VERSION,
  CALL_IN_OUTLINE_SYSTEM_PROMPT,
  writerSystemPromptFor,
  writerPromptVersionFor,
} from './writers/writer-prompts';
import {
  REVIEW_SCHEMA_VERSION,
  scriptReviewSchema,
  unknownStoryIds,
  type ScriptReview,
} from './reviewer/review.schema';
import {
  reviewerPromptVersionFor,
  reviewerSystemPromptFor,
  buildReviewPrompt,
} from './reviewer/reviewer-prompts';
import {
  buildScriptFromReply,
  describeOutlineProblem,
  describeRequestProblems,
} from './script-validator';
import { decideAfterReview } from './script-review-policy';
import { ScriptRequestError, ScriptRunError } from './types/script.types';
import type {
  Script,
  ScriptOutcome,
  ScriptRejection,
  ScriptRequest,
  ScriptTurn,
  WriterOutlineReply,
  WriterScriptReply,
} from './types/script.types';
import { writerOutlineSchema, writerScriptSchema } from './types/script.types';

export interface ScriptClock {
  now(): number;
}

export const SYSTEM_SCRIPT_CLOCK: ScriptClock = {
  now: () => Date.now(),
};

export const SCRIPT_LOOP_LIMITS = {
  maxReviewRounds: 3,
  maxTotalTokens: 250_000,
  maxWallClockMs: 10 * 60 * 1000,
  maxHardValidationAttempts: 2,
} as const;

class HardValidationFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HardValidationFailedError';
  }
}

function tokenCountForReply(
  usage: ScriptModelUsage | undefined,
  inputChars: number,
  outputChars: number,
): number {
  const total = usage?.totalTokens;
  if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
    return total;
  }
  const input = typeof usage?.inputTokens === 'number' ? usage.inputTokens : 0;
  const output =
    typeof usage?.outputTokens === 'number' ? usage.outputTokens : 0;
  if (Number.isFinite(input + output) && input + output > 0) {
    return input + output;
  }
  return Math.ceil((inputChars + outputChars) / 4);
}

const rejectionMessage = (messages: string[]): string => messages.join('; ');

/**
 * Code-owned writer/reviewer loop for one slot attempt. Every model prompt is
 * an independent structured call; the loop only orchestrates, validates and
 * applies the pure review policy. Provider errors, malformed reviewer replies
 * and guardrails throw ScriptRunError; only failed content becomes a rejection.
 */
export class ScriptWritingOrchestrator {
  private readonly logger = createServiceLogger(ScriptWritingOrchestrator.name);

  constructor(
    private readonly scriptModel: ScriptModel,
    @Optional() private readonly clock: ScriptClock = SYSTEM_SCRIPT_CLOCK,
    @Optional() private readonly imageLoader?: ModelImageLoader,
  ) {}

  async writeScript(request: ScriptRequest): Promise<ScriptOutcome> {
    const startedAt = this.clock.now();
    const pickedIds = request.stories.map((story) => story.id);
    const writerPromptVersion = writerPromptVersionFor(request.slot.kind);
    const reviewerPromptVersion = reviewerPromptVersionFor(request.slot.kind);
    const reviewerSystemPrompt = reviewerSystemPromptFor(request.slot.kind);
    const reviewerSchemaVersion = REVIEW_SCHEMA_VERSION;

    const requestProblems = describeRequestProblems(request);
    if (requestProblems.length > 0) {
      const message = `script request is invalid: ${rejectionMessage(requestProblems)}`;
      this.logger.error(
        {
          failure: 'invalid_request',
          slotId: request.slot.id,
          kind: request.slot.kind,
          storyIds: pickedIds,
          writerPromptVersion,
          reviewerPromptVersion,
          reviewerSchemaVersion,
        },
        message,
      );
      throw new ScriptRequestError(message);
    }

    let totalTokens = 0;
    const elapsedMs = (): number => this.clock.now() - startedAt;
    const priorReviews: ScriptReview[] = [];
    const imagePaths = storyImagePaths(
      request.stories.flatMap((story) => story.items),
    );
    let loadedImages: readonly ModelImageInput[] | undefined;

    const checkBeforeCall = (): void => {
      if (elapsedMs() >= SCRIPT_LOOP_LIMITS.maxWallClockMs) {
        throw new ScriptRunError(
          `wall-clock limit of ${SCRIPT_LOOP_LIMITS.maxWallClockMs} ms exceeded (${elapsedMs()} ms elapsed)`,
          'guardrail',
        );
      }
      if (totalTokens >= SCRIPT_LOOP_LIMITS.maxTotalTokens) {
        throw new ScriptRunError(
          `token budget of ${SCRIPT_LOOP_LIMITS.maxTotalTokens} exhausted (${totalTokens} used)`,
          'guardrail',
        );
      }
    };

    const charge = (
      usage: ScriptModelUsage | undefined,
      systemPrompt: string,
      prompt: string,
      images: readonly ModelImageInput[],
      outputChars: number,
    ): void => {
      const imageChars = images.reduce(
        (total, image) => total + image.dataBase64.length,
        0,
      );
      totalTokens += tokenCountForReply(
        usage,
        systemPrompt.length + prompt.length + imageChars,
        outputChars,
      );
      if (totalTokens > SCRIPT_LOOP_LIMITS.maxTotalTokens) {
        throw new ScriptRunError(
          `token budget of ${SCRIPT_LOOP_LIMITS.maxTotalTokens} exceeded (${totalTokens} used)`,
          'guardrail',
        );
      }
      if (elapsedMs() > SCRIPT_LOOP_LIMITS.maxWallClockMs) {
        throw new ScriptRunError(
          `wall-clock limit of ${SCRIPT_LOOP_LIMITS.maxWallClockMs} ms exceeded (${elapsedMs()} ms elapsed)`,
          'guardrail',
        );
      }
    };

    const imagesFor = async (
      supportsImages: boolean,
    ): Promise<readonly ModelImageInput[]> => {
      if (!supportsImages || imagePaths.length === 0 || !this.imageLoader) {
        return [];
      }
      if (loadedImages === undefined) {
        loadedImages = await this.imageLoader.load(imagePaths);
      }
      return loadedImages;
    };

    const providerFailure = (role: 'writer' | 'reviewer', error: unknown) => {
      const failure = error instanceof Error ? error : new Error(String(error));
      this.logger.error(
        {
          failure: 'provider_outage',
          role,
          slotId: request.slot.id,
          kind: request.slot.kind,
          storyIds: pickedIds,
          err: failure,
          writerPromptVersion,
          reviewerPromptVersion,
          reviewerSchemaVersion,
        },
        `Script ${role} model call failed; this is an outage, not a script rejection`,
      );
      return new ScriptRunError(
        `Script ${role} model call failed: ${failure.message}`,
        'provider',
        { cause: error },
      );
    };

    const promptWriter = async <T>(
      prompt: string,
      schema: ZodType<T>,
      systemPrompt: string,
    ): Promise<ScriptModelReply<T>> => {
      checkBeforeCall();
      const images = await imagesFor(this.scriptModel.supportsImages('writer'));
      let reply: ScriptModelReply<T>;
      try {
        reply = await this.scriptModel.generateStructured({
          role: 'writer',
          systemPrompt,
          prompt,
          schema,
          ...(images.length > 0 ? { images } : {}),
        });
      } catch (error) {
        if (error instanceof ScriptModelFormatError) {
          charge(
            error.usage,
            systemPrompt,
            prompt,
            images,
            error.rejectedText?.length ?? 0,
          );
          throw error;
        }
        throw providerFailure('writer', error);
      }
      charge(
        reply.usage,
        systemPrompt,
        prompt,
        images,
        JSON.stringify(reply.value).length,
      );
      return reply;
    };

    const promptReviewer = async (prompt: string): Promise<ScriptReview> => {
      checkBeforeCall();
      const images = await imagesFor(
        this.scriptModel.supportsImages('reviewer'),
      );
      let reply: ScriptModelReply<ScriptReview>;
      try {
        reply = await this.scriptModel.generateStructured({
          role: 'reviewer',
          systemPrompt: reviewerSystemPrompt,
          prompt,
          schema: scriptReviewSchema,
          ...(images.length > 0 ? { images } : {}),
        });
      } catch (error) {
        if (error instanceof ScriptModelFormatError) {
          charge(
            error.usage,
            reviewerSystemPrompt,
            prompt,
            images,
            error.rejectedText?.length ?? 0,
          );
          this.logger.error(
            {
              failure: 'reviewer_format_failure',
              slotId: request.slot.id,
              kind: request.slot.kind,
              storyIds: pickedIds,
              writerPromptVersion,
              reviewerPromptVersion,
              reviewerSchemaVersion,
            },
            `reviewer output was invalid: ${error.message}`,
          );
          throw new ScriptRunError(
            `reviewer output was invalid: ${error.message}`,
            'reviewer_format',
            { cause: error },
          );
        }
        throw providerFailure('reviewer', error);
      }
      charge(
        reply.usage,
        reviewerSystemPrompt,
        prompt,
        images,
        JSON.stringify(reply.value).length,
      );
      return reply.value;
    };

    const namedStoryForReview = (review: ScriptReview): string | undefined => {
      const named = new Set<string>();
      for (const issue of review.issues) {
        if (issue.severity === 'hard_blocker' && issue.storyId !== undefined) {
          named.add(issue.storyId);
        }
      }
      return named.size === 1 ? [...named][0] : undefined;
    };

    const contentRejection = (
      cause: ScriptRejection['cause'],
      reason: string,
      review?: ScriptReview,
    ): ScriptOutcome => {
      const rejection: ScriptRejection = {
        cause,
        reason,
        slotId: request.slot.id,
        storyIds: pickedIds,
      };
      const named = review ? namedStoryForReview(review) : undefined;
      if (named !== undefined) rejection.storyId = named;
      this.logger.error(
        {
          failure:
            cause === 'hard_validation'
              ? 'hard_validation_failed'
              : 'review_hard_blocker',
          slotId: request.slot.id,
          kind: request.slot.kind,
          storyIds: pickedIds,
          reviewRounds: priorReviews.length,
          totalTokens,
          elapsedMs: elapsedMs(),
          writerPromptVersion,
          reviewerPromptVersion,
          reviewerSchemaVersion,
          ...(named ? { namedStoryId: named } : {}),
        },
        reason,
      );
      return { kind: 'rejected', rejection };
    };

    const repairNote = (
      problem: string | undefined,
      rejectedOutput: string,
    ): WriterRepairNote | undefined =>
      problem === undefined ? undefined : { reason: problem, rejectedOutput };

    const generateOutline = async (): Promise<string> => {
      let problem: string | undefined;
      let rejectedOutput = '';
      for (
        let attempt = 1;
        attempt <= SCRIPT_LOOP_LIMITS.maxHardValidationAttempts;
        attempt++
      ) {
        const prompt = buildOutlinePrompt(
          request,
          repairNote(problem, rejectedOutput),
        );
        let reply: ScriptModelReply<WriterOutlineReply>;
        try {
          reply = await promptWriter(
            prompt,
            writerOutlineSchema,
            CALL_IN_OUTLINE_SYSTEM_PROMPT,
          );
        } catch (error) {
          if (error instanceof ScriptModelFormatError) {
            problem = `outline answer was invalid: ${error.message}`;
            rejectedOutput = error.rejectedText ?? '';
            this.logger.warn(
              {
                role: 'writer',
                phase: 'call-in-outline',
                attempt,
                problem,
                slotId: request.slot.id,
                writerPromptVersion: CALL_IN_OUTLINE_PROMPT_VERSION,
              },
              'Call-in outline failed hard validation',
            );
            continue;
          }
          throw error;
        }
        problem = describeOutlineProblem(reply.value.outline) ?? undefined;
        if (problem === undefined) return reply.value.outline;
        problem = `outline is invalid: ${problem}`;
        rejectedOutput = reply.value.outline;
        this.logger.warn(
          {
            role: 'writer',
            phase: 'call-in-outline',
            attempt,
            problem,
            slotId: request.slot.id,
            writerPromptVersion: CALL_IN_OUTLINE_PROMPT_VERSION,
          },
          'Call-in outline failed hard validation',
        );
      }
      throw new HardValidationFailedError(
        `hard validation failed after ${SCRIPT_LOOP_LIMITS.maxHardValidationAttempts} attempts: call-in outline rejected: ${problem ?? 'unknown error'}`,
      );
    };

    const generateDialogue = async (
      outline: string | undefined,
      previous?: { review: ScriptReview; currentDraft: readonly ScriptTurn[] },
    ): Promise<Script> => {
      let problem: string | undefined;
      let rejectedOutput = '';
      for (
        let attempt = 1;
        attempt <= SCRIPT_LOOP_LIMITS.maxHardValidationAttempts;
        attempt++
      ) {
        const prompt = buildScriptPrompt({
          request,
          ...(outline !== undefined ? { outline } : {}),
          ...(previous
            ? {
                currentDraft: previous.currentDraft,
                review: previous.review,
              }
            : {}),
          ...(repairNote(problem, rejectedOutput)
            ? { repair: repairNote(problem, rejectedOutput) }
            : {}),
        });
        let reply: ScriptModelReply<WriterScriptReply>;
        try {
          reply = await promptWriter(
            prompt,
            writerScriptSchema,
            writerSystemPromptFor(request.slot.kind),
          );
        } catch (error) {
          if (error instanceof ScriptModelFormatError) {
            problem = `script answer was invalid: ${error.message}`;
            rejectedOutput = error.rejectedText ?? '';
            this.logger.warn(
              {
                role: 'writer',
                phase: request.slot.kind,
                attempt,
                problem,
                slotId: request.slot.id,
              },
              'Script failed hard validation',
            );
            continue;
          }
          throw error;
        }
        const result = buildScriptFromReply({
          request,
          reply: reply.value,
          ...(outline !== undefined ? { outline } : {}),
        });
        if (result.valid) return result.script;
        problem = result.problems.join('; ');
        rejectedOutput = JSON.stringify(reply.value, null, 2);
        this.logger.warn(
          {
            role: 'writer',
            phase: request.slot.kind,
            attempt,
            problem,
            slotId: request.slot.id,
          },
          'Script failed hard validation',
        );
      }
      throw new HardValidationFailedError(
        `hard validation failed after ${SCRIPT_LOOP_LIMITS.maxHardValidationAttempts} attempts: ${request.slot.kind} script rejected: ${problem ?? 'unknown error'}`,
      );
    };

    try {
      let draft: Script;
      let callInOutline: string | undefined;
      if (request.slot.kind === 'call_in') {
        callInOutline = await generateOutline();
        draft = await generateDialogue(callInOutline);
      } else {
        draft = await generateDialogue(undefined);
      }

      for (
        let round = 1;
        round <= SCRIPT_LOOP_LIMITS.maxReviewRounds;
        round++
      ) {
        const reviewPrompt = buildReviewPrompt(
          request,
          draft.turns,
          priorReviews,
        );
        const review = await promptReviewer(reviewPrompt);
        const unknown = unknownStoryIds(review, pickedIds);
        if (unknown.length > 0) {
          throw new ScriptRunError(
            `reviewer named story id(s) not in the picked set: ${unknown.join(', ')}`,
            'reviewer_format',
          );
        }
        priorReviews.push(review);
        const issueCounts = {
          hard_blocker: review.issues.filter(
            (issue) => issue.severity === 'hard_blocker',
          ).length,
          should_fix: review.issues.filter(
            (issue) => issue.severity === 'should_fix',
          ).length,
        };
        this.logger.info(
          {
            role: 'reviewer',
            reviewRound: round,
            issueCounts,
            totalTokens,
            elapsedMs: elapsedMs(),
            slotId: request.slot.id,
            kind: request.slot.kind,
            storyIds: pickedIds,
            writerPromptVersion,
            reviewerPromptVersion,
            reviewerSchemaVersion,
          },
          'Script review recorded',
        );

        const action = decideAfterReview(
          review,
          round,
          SCRIPT_LOOP_LIMITS.maxReviewRounds,
        );
        if (action.kind === 'accept') {
          this.logger.info(
            {
              slotId: request.slot.id,
              kind: request.slot.kind,
              storyIds: pickedIds,
              turns: draft.turns.length,
              reviewRounds: round,
              remainingIssues: action.remainingIssues.length,
              totalTokens,
              elapsedMs: elapsedMs(),
              writerPromptVersion,
              reviewerPromptVersion,
              reviewerSchemaVersion,
            },
            'Writer/reviewer loop accepted the script',
          );
          return {
            kind: 'ready',
            script: draft,
            remainingIssues: action.remainingIssues,
          };
        }
        if (action.kind === 'reject') {
          const blockers = review.issues
            .filter((issue) => issue.severity === 'hard_blocker')
            .map((issue) => issue.issue)
            .join('; ');
          return contentRejection(
            'review_hard_blocker',
            `final review contains hard blocker(s): ${blockers}`,
            review,
          );
        }

        draft =
          request.slot.kind === 'call_in'
            ? await generateDialogue(callInOutline, {
                review,
                currentDraft: draft.turns,
              })
            : await generateDialogue(undefined, {
                review,
                currentDraft: draft.turns,
              });
      }
      throw new Error('review loop ended without a decision');
    } catch (error) {
      if (error instanceof HardValidationFailedError) {
        return contentRejection('hard_validation', error.message);
      }
      throw error;
    }
  }
}
