import { Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PiAgentRuntime,
  PiStructuredAnswerError,
} from '../infrastructure/pi/pi-agent-runtime';
import type {
  PiAgentReply,
  PiAgentStructuredReply,
} from '../infrastructure/pi/pi-agent-runtime';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { ModelImageLoader } from '../infrastructure/llm/model-image-loader.service';
import type { ModelImageInput } from '../infrastructure/llm/model-image-input';
import { storyImagePaths } from '../story/stored-story-images';
import { PiScriptWriter } from './writers/pi-script-writer';
import type { PiWriterAgent } from './writers/pi-script-writer';
import { PiScriptReviewer } from './reviewer/pi-script-reviewer';
import type { PiReviewerAgent } from './reviewer/pi-script-reviewer';
import {
  buildOutlinePrompt,
  buildScriptPrompt,
  type WriterRepairNote,
  writerPromptVersionFor,
} from './writers/writer-prompts';
import {
  REVIEW_SCHEMA_VERSION,
  unknownStoryIds,
  type ScriptReview,
} from './reviewer/review.schema';
import {
  REVIEWER_PROMPT_VERSION,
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
  WriterScriptReply,
} from './types/script.types';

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
  usage: PiAgentReply['usage'] | undefined,
  inputChars: number,
  outputChars: number,
): number {
  const total = usage?.totalTokens;
  if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
    return total;
  }
  const input = typeof usage?.input === 'number' ? usage.input : 0;
  const output = typeof usage?.output === 'number' ? usage.output : 0;
  if (Number.isFinite(input + output) && input + output > 0) {
    return input + output;
  }
  return Math.ceil((inputChars + outputChars) / 4);
}

const rejectionMessage = (messages: string[]): string => messages.join('; ');

/**
 * Code-owned Pi writer/reviewer loop for one slot attempt. Every model prompt
 * gets a fresh session; the loop only orchestrates, validates and applies the
 * pure review policy. Provider errors, malformed reviewer replies and
 * guardrails throw ScriptRunError; only failed content becomes a rejection.
 */
export class ScriptWritingOrchestrator {
  private readonly logger = createServiceLogger(ScriptWritingOrchestrator.name);
  private readonly writerFactory: PiScriptWriter;
  private readonly reviewerFactory: PiScriptReviewer;

  constructor(
    piRuntime: PiAgentRuntime,
    configService: ConfigService,
    @Optional() private readonly clock: ScriptClock = SYSTEM_SCRIPT_CLOCK,
    @Optional() private readonly imageLoader?: ModelImageLoader,
  ) {
    this.writerFactory = new PiScriptWriter(piRuntime, configService);
    this.reviewerFactory = new PiScriptReviewer(piRuntime, configService);
  }

  async writeScript(request: ScriptRequest): Promise<ScriptOutcome> {
    const startedAt = this.clock.now();
    const pickedIds = request.stories.map((story) => story.id);
    const writerPromptVersion = writerPromptVersionFor(request.slot.kind);
    const reviewerPromptVersion = REVIEWER_PROMPT_VERSION;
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
      usage: PiAgentReply['usage'] | undefined,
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
        `Pi ${role} provider call failed; this is an outage, not a script rejection`,
      );
      return new ScriptRunError(
        `Pi ${role} provider call failed: ${failure.message}`,
        'provider',
        { cause: error },
      );
    };

    const promptWriter = async <T>(
      prompt: string,
      call: (
        agent: PiWriterAgent,
        images?: readonly ModelImageInput[],
      ) => Promise<PiAgentStructuredReply<T>>,
    ): Promise<PiAgentStructuredReply<T>> => {
      checkBeforeCall();
      const agent = this.writerFactory.open(request);
      const images = await imagesFor(agent.supportsImages);
      let reply: PiAgentStructuredReply<T>;
      try {
        reply =
          images.length > 0 ? await call(agent, images) : await call(agent);
      } catch (error) {
        if (error instanceof PiStructuredAnswerError) {
          charge(
            error.usage,
            agent.systemPrompt,
            prompt,
            images,
            error.answerText?.length ?? 0,
          );
          throw error;
        }
        throw providerFailure('writer', error);
      }
      charge(
        reply.usage,
        agent.systemPrompt,
        prompt,
        images,
        JSON.stringify(reply.value).length,
      );
      return reply;
    };

    const promptReviewer = async (prompt: string): Promise<ScriptReview> => {
      checkBeforeCall();
      const agent: PiReviewerAgent = this.reviewerFactory.open();
      const images = await imagesFor(agent.supportsImages);
      let reply: PiAgentStructuredReply<ScriptReview>;
      try {
        reply =
          images.length > 0
            ? await agent.promptReview(prompt, images)
            : await agent.promptReview(prompt);
      } catch (error) {
        if (error instanceof PiStructuredAnswerError) {
          charge(
            error.usage,
            agent.systemPrompt,
            prompt,
            images,
            error.answerText?.length ?? 0,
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
        agent.systemPrompt,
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
        let reply: PiAgentStructuredReply<{ outline: string }>;
        try {
          reply = await promptWriter(prompt, (agent, images) =>
            agent.promptOutline(prompt, images),
          );
        } catch (error) {
          if (error instanceof PiStructuredAnswerError) {
            problem = `outline answer was invalid: ${error.message}`;
            rejectedOutput = error.answerText ?? '';
            this.logger.warn(
              {
                role: 'writer',
                phase: 'call-in-outline',
                attempt,
                problem,
                slotId: request.slot.id,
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
        let reply: PiAgentStructuredReply<WriterScriptReply>;
        try {
          reply = await promptWriter(prompt, (agent, images) =>
            agent.promptScript(prompt, images),
          );
        } catch (error) {
          if (error instanceof PiStructuredAnswerError) {
            problem = `script answer was invalid: ${error.message}`;
            rejectedOutput = error.answerText ?? '';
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
          nitpick: review.issues.filter((issue) => issue.severity === 'nitpick')
            .length,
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
          'Pi script review recorded',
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
            'Pi writer/reviewer loop accepted the script',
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
