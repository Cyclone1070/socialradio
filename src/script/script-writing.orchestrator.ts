import { Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PiAgentRuntime } from '../infrastructure/pi/pi-agent-runtime';
import type { PiAgentReply } from '../infrastructure/pi/pi-agent-runtime';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { ModelImageLoader } from '../infrastructure/llm/model-image-loader.service';
import type { ModelImageInput } from '../infrastructure/llm/model-image-input';
import { storyImagePaths } from '../story/stored-story-images';
import { PiScriptWriter } from './writers/pi-script-writer';
import { PiScriptReviewer } from './reviewer/pi-script-reviewer';
import {
  buildCallInDialoguePrompt,
  buildCallInOutlinePrompt,
  buildNewsScriptPrompt,
  buildRewritePrompt,
  writerPromptVersionFor,
} from './writers/writer-prompts';
import {
  REVIEW_SCHEMA_VERSION,
  ScriptReviewFormatError,
  blockingIssues,
  parseScriptReview,
  sameBlockingIssues,
} from './reviewer/review.schema';
import type { ScriptReview } from './reviewer/review.schema';
import {
  REVIEWER_PROMPT_VERSION,
  buildReviewPrompt,
} from './reviewer/reviewer-prompts';
import {
  ScriptParseError,
  parseOutlineOutput,
  parseWriterScriptOutput,
} from './script-parser';
import type { ParsedWriterScript } from './script-parser';
import {
  allowedSpeakersForRequest,
  describeOutlineProblem,
  describeRequestProblems,
  normalizeSpeakerForCast,
  validateScript,
} from './script-validator';
import type {
  ScriptData,
  ScriptOutcome,
  ScriptRejection,
  ScriptRequest,
  ScriptTurn,
} from './types/script.types';

export interface ScriptClock {
  now(): number;
}

export const SYSTEM_SCRIPT_CLOCK: ScriptClock = {
  now: () => Date.now(),
};

export const SCRIPT_LOOP_LIMITS = {
  maxReviewerVerdicts: 3,
  maxTotalTokens: 250_000,
  maxWallClockMs: 10 * 60 * 1000,
  maxHardValidationAttempts: 2,
} as const;

type LoopLimitLabel =
  'budget_exhausted' | 'review_rounds_exhausted' | 'stalled_progress';

class LoopLimitError extends Error {
  constructor(
    readonly label: LoopLimitLabel,
    message: string,
  ) {
    super(message);
    this.name = 'LoopLimitError';
  }
}

class HardValidationFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HardValidationFailedError';
  }
}

interface HardValidDraft {
  turns: ScriptTurn[];
  outline?: string;
  script: ScriptData;
}

interface AuditedDraft {
  draft: HardValidDraft;
  score?: number;
}

type DraftMode =
  { kind: 'initial' } | { kind: 'rewrite'; review: ScriptReview };

function tokenCountForReply(reply: PiAgentReply, inputChars: number): number {
  const usage = reply.usage;
  const total = usage?.totalTokens;
  if (typeof total === 'number' && Number.isFinite(total) && total > 0) {
    return total;
  }
  const input = typeof usage?.input === 'number' ? usage.input : 0;
  const output = typeof usage?.output === 'number' ? usage.output : 0;
  if (Number.isFinite(input + output) && input + output > 0) {
    return input + output;
  }
  return Math.ceil((inputChars + reply.text.length) / 4);
}

/**
 * Code-owned Pi writer/reviewer loop for one slot attempt. It builds the
 * complete material prompts, owns hard validation and stop rules, and counts
 * provider usage/time against the locked limits. Provider errors propagate as
 * outages; loop failures and invalid content end as ScriptRejection.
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
      const reason = `script request is invalid: ${requestProblems.join('; ')}`;
      const rejection: ScriptRejection = {
        reason,
        slotId: request.slot.id,
        storyIds: pickedIds,
      };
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
        reason,
      );
      return { kind: 'rejected', rejection };
    }

    const writer = this.writerFactory.open(request);
    const reviewer = this.reviewerFactory.open();
    const imagePaths = storyImagePaths(
      request.stories.flatMap((story) => story.items),
    );
    const modelImages: readonly ModelImageInput[] =
      imagePaths.length > 0 &&
      this.imageLoader !== undefined &&
      (writer.supportsImages || reviewer.supportsImages)
        ? await this.imageLoader.load(imagePaths)
        : [];
    let totalTokens = 0;
    let reviewerVerdicts = 0;
    const priorReviews: ScriptReview[] = [];
    let lastReview: ScriptReview | undefined;
    let bestDraft: AuditedDraft | null = null;
    const elapsedMs = (): number => this.clock.now() - startedAt;

    const checkBeforeCall = (): void => {
      if (elapsedMs() >= SCRIPT_LOOP_LIMITS.maxWallClockMs) {
        throw new LoopLimitError(
          'budget_exhausted',
          `wall-clock limit of ${SCRIPT_LOOP_LIMITS.maxWallClockMs} ms exceeded (${elapsedMs()} ms elapsed)`,
        );
      }
      if (totalTokens >= SCRIPT_LOOP_LIMITS.maxTotalTokens) {
        throw new LoopLimitError(
          'budget_exhausted',
          `token budget of ${SCRIPT_LOOP_LIMITS.maxTotalTokens} exhausted (${totalTokens} used)`,
        );
      }
    };

    const recordUsage = (
      systemPrompt: string,
      input: string,
      reply: PiAgentReply,
      images: readonly ModelImageInput[] = [],
    ): void => {
      const imageChars = images.reduce(
        (total, image) => total + image.dataBase64.length,
        0,
      );
      const tokens = tokenCountForReply(
        reply,
        systemPrompt.length + input.length + imageChars,
      );
      totalTokens += tokens;
      if (totalTokens > SCRIPT_LOOP_LIMITS.maxTotalTokens) {
        throw new LoopLimitError(
          'budget_exhausted',
          `token budget of ${SCRIPT_LOOP_LIMITS.maxTotalTokens} exceeded (${totalTokens} used)`,
        );
      }
      if (elapsedMs() > SCRIPT_LOOP_LIMITS.maxWallClockMs) {
        throw new LoopLimitError(
          'budget_exhausted',
          `wall-clock limit of ${SCRIPT_LOOP_LIMITS.maxWallClockMs} ms exceeded (${elapsedMs()} ms elapsed)`,
        );
      }
    };

    const providerOutage = (
      role: 'writer' | 'reviewer',
      error: unknown,
    ): Error => {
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
      return failure;
    };

    const callWriter = async (prompt: string): Promise<PiAgentReply> => {
      checkBeforeCall();
      const images = writer.supportsImages ? modelImages : [];
      let reply: PiAgentReply;
      try {
        reply =
          images.length > 0
            ? await writer.prompt(prompt, images)
            : await writer.prompt(prompt);
      } catch (error) {
        throw providerOutage('writer', error);
      }
      recordUsage(writer.systemPrompt, prompt, reply, images);
      return reply;
    };

    const callReviewer = async (prompt: string): Promise<PiAgentReply> => {
      checkBeforeCall();
      const images = reviewer.supportsImages ? modelImages : [];
      let reply: PiAgentReply;
      try {
        reply =
          images.length > 0
            ? await reviewer.prompt(prompt, images)
            : await reviewer.prompt(prompt);
      } catch (error) {
        throw providerOutage('reviewer', error);
      }
      recordUsage(reviewer.systemPrompt, prompt, reply, images);
      return reply;
    };

    const bestDraftForLog = (): Record<string, unknown> | undefined => {
      if (!bestDraft) return undefined;
      return {
        turns: bestDraft.draft.turns,
        ...(bestDraft.draft.outline !== undefined
          ? { outline: bestDraft.draft.outline }
          : {}),
        ...(bestDraft.score !== undefined ? { score: bestDraft.score } : {}),
      };
    };

    const namedStoryForReview = (
      review: ScriptReview | undefined,
    ): string | undefined => {
      if (!review || request.slot.kind !== 'news_roundup') return undefined;
      const picked = new Set(pickedIds);
      const named = new Set<string>();
      for (const issue of blockingIssues(review)) {
        if (issue.storyId && picked.has(issue.storyId)) {
          named.add(issue.storyId);
        }
      }
      return named.size === 1 ? [...named][0] : undefined;
    };

    const rejectWithFailure = (
      label: string,
      reason: string,
      options: { review?: ScriptReview; extra?: Record<string, unknown> } = {},
    ): ScriptOutcome => {
      const namedStoryId = namedStoryForReview(options.review);
      const rejection: ScriptRejection = {
        reason,
        slotId: request.slot.id,
        storyIds: pickedIds,
      };
      if (namedStoryId) rejection.storyId = namedStoryId;
      this.logger.error(
        {
          failure: label,
          slotId: request.slot.id,
          kind: request.slot.kind,
          storyIds: pickedIds,
          reviewerVerdicts,
          totalTokens,
          elapsedMs: elapsedMs(),
          writerPromptVersion,
          reviewerPromptVersion,
          reviewerSchemaVersion,
          bestDraft: bestDraftForLog(),
          ...(namedStoryId ? { namedStoryId } : {}),
          ...(options.extra ?? {}),
        },
        reason,
      );
      return { kind: 'rejected', rejection };
    };

    const allowed = allowedSpeakersForRequest(request);
    const parseOptions = {
      allowedSpeakers: allowed,
      normalizeSpeaker: (speaker: string) =>
        normalizeSpeakerForCast(speaker, allowed),
      minTurns: 1,
    };

    const buildDraft = (
      turns: ScriptTurn[],
      outline?: string,
    ): HardValidDraft => {
      const script: ScriptData = {
        slotId: request.slot.id,
        kind: request.slot.kind,
        storyIds: pickedIds,
        ...(request.reporterStoryId !== undefined
          ? { reporterStoryId: request.reporterStoryId }
          : {}),
        turns,
        ...(outline !== undefined ? { outline } : {}),
      };
      const draft: HardValidDraft = { turns, script };
      if (outline !== undefined) draft.outline = outline;
      return draft;
    };

    const repairNote = (problem: string | undefined, rejectedOutput: string) =>
      problem === undefined ? undefined : { reason: problem, rejectedOutput };

    const generateOutline = async (): Promise<string> => {
      let problem: string | undefined;
      let rejectedOutput = '';
      for (
        let attempt = 1;
        attempt <= SCRIPT_LOOP_LIMITS.maxHardValidationAttempts;
        attempt++
      ) {
        const prompt = buildCallInOutlinePrompt(
          request,
          repairNote(problem, rejectedOutput),
        );
        const reply = await callWriter(prompt);
        rejectedOutput = reply.text;
        try {
          const outline = parseOutlineOutput(reply.text);
          const outlineProblem = describeOutlineProblem(outline);
          if (outlineProblem !== null) {
            problem = `outline is invalid: ${outlineProblem}`;
          } else {
            return outline;
          }
        } catch (error) {
          if (error instanceof ScriptParseError) {
            problem = error.message;
          } else {
            throw error;
          }
        }
        this.logger.warn(
          {
            role: 'writer',
            phase: 'call-in-outline',
            attempt,
            problem,
            slotId: request.slot.id,
            writerPromptVersion,
          },
          'Call-in outline failed hard validation',
        );
      }
      throw new HardValidationFailedError(
        `hard validation failed after ${SCRIPT_LOOP_LIMITS.maxHardValidationAttempts} attempts: call-in outline rejected: ${problem ?? 'unknown error'}`,
      );
    };

    const generateCallInDialogue = async (
      outline: string,
      mode: DraftMode,
    ): Promise<HardValidDraft> => {
      let problem: string | undefined;
      let rejectedOutput = '';
      for (
        let attempt = 1;
        attempt <= SCRIPT_LOOP_LIMITS.maxHardValidationAttempts;
        attempt++
      ) {
        const repair = repairNote(problem, rejectedOutput);
        const prompt =
          mode.kind === 'initial'
            ? buildCallInDialoguePrompt(request, outline, repair)
            : buildRewritePrompt(request, mode.review, repair);
        const reply = await callWriter(prompt);
        rejectedOutput = reply.text;
        let parsed: ParsedWriterScript;
        try {
          parsed = parseWriterScriptOutput(reply.text, parseOptions);
        } catch (error) {
          if (error instanceof ScriptParseError) {
            problem = error.message;
            this.logger.warn(
              {
                role: 'writer',
                phase: 'call-in-dialogue',
                attempt,
                problem,
                slotId: request.slot.id,
                writerPromptVersion,
              },
              'Call-in dialogue failed hard validation',
            );
            continue;
          }
          throw error;
        }
        const validation = validateScript({
          request,
          turns: parsed.turns,
          outline,
          claimedStoryIds: parsed.storyIds,
        });
        if (!validation.valid) {
          problem = validation.problems.join('; ');
          this.logger.warn(
            {
              role: 'writer',
              phase: 'call-in-dialogue',
              attempt,
              problem,
              slotId: request.slot.id,
              writerPromptVersion,
            },
            'Call-in dialogue failed hard validation',
          );
          continue;
        }
        return buildDraft(parsed.turns, outline);
      }
      throw new HardValidationFailedError(
        `hard validation failed after ${SCRIPT_LOOP_LIMITS.maxHardValidationAttempts} attempts: call-in dialogue rejected: ${problem ?? 'unknown error'}`,
      );
    };

    const generateNews = async (mode: DraftMode): Promise<HardValidDraft> => {
      let problem: string | undefined;
      let rejectedOutput = '';
      for (
        let attempt = 1;
        attempt <= SCRIPT_LOOP_LIMITS.maxHardValidationAttempts;
        attempt++
      ) {
        const repair = repairNote(problem, rejectedOutput);
        const prompt =
          mode.kind === 'initial'
            ? buildNewsScriptPrompt(request, repair)
            : buildRewritePrompt(request, mode.review, repair);
        const reply = await callWriter(prompt);
        rejectedOutput = reply.text;
        let parsed: ParsedWriterScript;
        try {
          parsed = parseWriterScriptOutput(reply.text, parseOptions);
        } catch (error) {
          if (error instanceof ScriptParseError) {
            problem = error.message;
            this.logger.warn(
              {
                role: 'writer',
                phase: 'news',
                attempt,
                problem,
                slotId: request.slot.id,
                writerPromptVersion,
              },
              'News script failed hard validation',
            );
            continue;
          }
          throw error;
        }
        const validation = validateScript({
          request,
          turns: parsed.turns,
          claimedStoryIds: parsed.storyIds,
        });
        if (!validation.valid) {
          problem = validation.problems.join('; ');
          this.logger.warn(
            {
              role: 'writer',
              phase: 'news',
              attempt,
              problem,
              slotId: request.slot.id,
              writerPromptVersion,
            },
            'News script failed hard validation',
          );
          continue;
        }
        return buildDraft(parsed.turns);
      }
      throw new HardValidationFailedError(
        `hard validation failed after ${SCRIPT_LOOP_LIMITS.maxHardValidationAttempts} attempts: news script rejected: ${problem ?? 'unknown error'}`,
      );
    };

    try {
      let draft: HardValidDraft;
      let callInOutline: string | undefined;
      if (request.slot.kind === 'call_in') {
        callInOutline = await generateOutline();
        draft = await generateCallInDialogue(callInOutline, {
          kind: 'initial',
        });
      } else {
        draft = await generateNews({ kind: 'initial' });
      }
      bestDraft = { draft };

      for (;;) {
        if (reviewerVerdicts >= SCRIPT_LOOP_LIMITS.maxReviewerVerdicts) {
          throw new LoopLimitError(
            'review_rounds_exhausted',
            `reviewer verdict limit of ${SCRIPT_LOOP_LIMITS.maxReviewerVerdicts} reached`,
          );
        }
        const reviewPrompt = buildReviewPrompt(
          request,
          draft.turns,
          priorReviews,
        );
        const reply = await callReviewer(reviewPrompt);
        let review: ScriptReview;
        try {
          review = parseScriptReview(reply.text);
        } catch (error) {
          if (error instanceof ScriptReviewFormatError) {
            return rejectWithFailure(
              'reviewer_output_invalid',
              `reviewer output was invalid: ${error.message}`,
            );
          }
          throw error;
        }
        reviewerVerdicts++;
        priorReviews.push(review);
        lastReview = review;
        if (
          !bestDraft ||
          bestDraft.score === undefined ||
          review.score > bestDraft.score
        ) {
          bestDraft = { draft, score: review.score };
        }
        this.logger.info(
          {
            role: 'reviewer',
            verdict: review.verdict,
            score: review.score,
            blockingIssues: blockingIssues(review).map((issue) => issue.issue),
            reviewerVerdicts,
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
        if (review.verdict === 'satisfied') {
          this.logger.info(
            {
              slotId: request.slot.id,
              kind: request.slot.kind,
              storyIds: pickedIds,
              turns: draft.turns.length,
              reviewerVerdicts,
              score: review.score,
              totalTokens,
              elapsedMs: elapsedMs(),
              writerPromptVersion,
              reviewerPromptVersion,
              reviewerSchemaVersion,
            },
            'Pi writer/reviewer loop produced a satisfied script',
          );
          return { kind: 'ready', script: draft.script };
        }
        if (reviewerVerdicts >= SCRIPT_LOOP_LIMITS.maxReviewerVerdicts) {
          const blocking = blockingIssues(review)
            .map((issue) => issue.issue)
            .join('; ');
          throw new LoopLimitError(
            'review_rounds_exhausted',
            `reviewer verdict limit of ${SCRIPT_LOOP_LIMITS.maxReviewerVerdicts} reached with blocking issues remaining: ${blocking}`,
          );
        }
        const previous =
          priorReviews.length >= 2
            ? priorReviews[priorReviews.length - 2]
            : undefined;
        if (previous) {
          const same = sameBlockingIssues(previous, review);
          const scoreStalled = review.score <= previous.score;
          if (same || scoreStalled) {
            const detail = same
              ? 'blocking issues are unchanged'
              : `review score did not improve (${previous.score} -> ${review.score})`;
            throw new LoopLimitError(
              'stalled_progress',
              `reviewer loop stalled after ${reviewerVerdicts} verdict(s): ${detail}`,
            );
          }
        }
        if (request.slot.kind === 'call_in') {
          if (callInOutline === undefined) {
            throw new Error('call-in outline missing during rewrite');
          }
          draft = await generateCallInDialogue(callInOutline, {
            kind: 'rewrite',
            review,
          });
        } else {
          draft = await generateNews({ kind: 'rewrite', review });
        }
      }
    } catch (error) {
      if (error instanceof LoopLimitError) {
        return rejectWithFailure(error.label, error.message, {
          review: lastReview,
        });
      }
      if (error instanceof HardValidationFailedError) {
        return rejectWithFailure('hard_validation_failed', error.message);
      }
      throw error;
    }
  }
}
