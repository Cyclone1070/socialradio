import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import {
  GATE_DECISION_CLIENT,
  type GateDecisionClient,
  type GateDecisionRequest,
  type GateDecisionResponse,
} from '../infrastructure/decisions/gate-decision.client';
import {
  STORY_GATE_PROMPT_VERSION,
  buildStoryGatePrompt,
  evaluateStoryGatePrechecks,
} from './prompts/story-gate.prompt';
import {
  STORY_GATE_REASON_CODES,
  type RedditStoryItemPayload,
  type RssStoryItemPayload,
  type StoryGateReasonCode,
  type StoryGateRequest,
  type StoryItemMaterial,
  type StoryItemPayload,
} from './types/story.types';
import { storyGateRetryDelaySeconds } from './story.constants';
import type { StoryClaimGuard } from './story-claim.guard';
import { ModelImageLoader } from '../infrastructure/llm/model-image-loader.service';

export interface StoryGateOutageOptions {
  retryAfterSeconds: number;
  attempts: number;
  storyId: string;
  cause?: unknown;
}

/**
 * A gate-provider or structured-output failure. The story stays open, its
 * gate_attempts was incremented conditionally and the sweep stopped; the
 * caller uses retryAfterSeconds for the channel's retry_after mark.
 */
export class StoryGateOutageError extends Error {
  readonly retryAfterSeconds: number;
  readonly attempts: number;
  readonly storyId: string;

  constructor(message: string, options: StoryGateOutageOptions) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'StoryGateOutageError';
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.attempts = options.attempts;
    this.storyId = options.storyId;
  }
}

export interface StoryGateSweepResult {
  /** Due open stories loaded for the channel before processing. */
  due: number;
  /** Conditional gate writes stored as approved (verdict good). */
  approved: number;
  /** Conditional gate writes stored as parked/gate_failed (verdict bad). */
  gateFailed: number;
  /** Conditional writes stored as parked/precheck_failed (no model call). */
  precheckFailed: number;
  /** Conditional writes that affected zero rows because of a concurrent race. */
  skipped: number;
}

function isRedditPayload(
  payload: StoryItemPayload,
): payload is RedditStoryItemPayload {
  return 'body' in payload && 'comments' in payload;
}

function isRssPayload(
  payload: StoryItemPayload,
): payload is RssStoryItemPayload {
  return 'summary' in payload;
}

function toStoryItemMaterial(item: StoryItem): StoryItemMaterial {
  const base = {
    itemId: item.itemId,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    sourceName: item.sourceName,
    title: item.title,
    url: item.url,
    author: item.author,
    score: item.score,
    publishedAt: item.publishedAt,
  };
  const payload = item.payload;
  if (item.itemKind === 'reddit_post') {
    if (!isRedditPayload(payload)) {
      throw new Error(
        'Story item ' +
          item.id +
          ' has a reddit_post kind but a non-Reddit payload',
      );
    }
    return { ...base, itemKind: 'reddit_post', payload };
  }
  if (!isRssPayload(payload)) {
    throw new Error(
      'Story item ' +
        item.id +
        ' has an rss_article kind but a non-RSS payload',
    );
  }
  return { ...base, itemKind: 'rss_article', payload };
}

function isStoryGateReasonCode(code: string): code is StoryGateReasonCode {
  return (STORY_GATE_REASON_CODES as readonly string[]).includes(code);
}

function normalizeReasonCodes(codes: readonly string[]): StoryGateReasonCode[] {
  const known: StoryGateReasonCode[] = [];
  for (const code of codes) {
    if (!isStoryGateReasonCode(code)) {
      throw new Error('Unknown story gate reason code: ' + code);
    }
    known.push(code);
  }
  return known;
}

@Injectable()
export class StoryGateService {
  constructor(
    @InjectRepository(StorySchema)
    private readonly storyRepo: EntityRepository<Story>,
    @InjectRepository(StoryItemSchema)
    private readonly storyItemRepo: EntityRepository<StoryItem>,
    @Inject(GATE_DECISION_CLIENT)
    private readonly gateDecisionClient: GateDecisionClient,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly modelImages?: ModelImageLoader,
  ) {}

  async gateDueStories(
    channelId: string,
    now?: Date,
    claimGuard?: StoryClaimGuard,
  ): Promise<StoryGateSweepResult> {
    const evaluatedAt = now ?? new Date();
    const result: StoryGateSweepResult = {
      due: 0,
      approved: 0,
      gateFailed: 0,
      precheckFailed: 0,
      skipped: 0,
    };
    await claimGuard?.assertHeld();

    const stories = await this.storyRepo.find(
      { channelId, status: 'open' },
      { orderBy: { useByAt: 'asc' } },
    );
    const dueStories = stories.filter(
      (story) =>
        story.channelId === channelId &&
        story.status === 'open' &&
        story.gatedVersion !== story.materialVersion,
    );
    result.due = dueStories.length;
    if (dueStories.length === 0) return result;

    const itemsByStory = await this.loadItems(
      channelId,
      dueStories.map((story) => story.id),
    );

    for (const story of dueStories) {
      await claimGuard?.assertHeld();
      const items = (itemsByStory.get(story.id) ?? []).filter(
        (item) => !item.suppressed && item.channelId === channelId,
      );
      const request: StoryGateRequest = {
        storyId: story.id,
        kind: story.kind,
        title: story.title,
        materialVersion: story.materialVersion,
        items: items.map(toStoryItemMaterial),
      };
      const precheck = evaluateStoryGatePrechecks(
        {
          kind: request.kind,
          title: request.title,
          useByAt: story.useByAt,
          items: request.items,
        },
        evaluatedAt,
      );
      const guard = {
        id: story.id,
        status: 'open' as const,
        materialVersion: story.materialVersion,
      };

      if (!precheck.ok) {
        const affected = await this.storyRepo.nativeUpdate(guard, {
          status: 'parked',
          parkedReason: 'precheck_failed',
          updatedAt: evaluatedAt,
        });
        if (affected === 0) result.skipped += 1;
        else result.precheckFailed += 1;
        continue;
      }

      const prompt = buildStoryGatePrompt(request);
      let decideRequest: GateDecisionRequest = prompt;
      if (
        this.imageInputEnabled() &&
        prompt.imagePaths &&
        prompt.imagePaths.length > 0
      ) {
        const images = (await this.modelImages?.load(prompt.imagePaths)) ?? [];
        if (images.length > 0) decideRequest = { ...prompt, images };
        await claimGuard?.assertHeld();
      }
      let decision: GateDecisionResponse;
      let reasonCodes: StoryGateReasonCode[];
      try {
        decision = await this.gateDecisionClient.decide(decideRequest);
        reasonCodes = normalizeReasonCodes(decision.reasonCodes);
      } catch (error) {
        await claimGuard?.assertHeld();
        const attempts = story.gateAttempts + 1;
        await this.storyRepo.nativeUpdate(guard, {
          gateAttempts: attempts,
          updatedAt: evaluatedAt,
        });
        const detail =
          error instanceof Error ? error.message : 'unknown gate error';
        throw new StoryGateOutageError(
          'Story gate decision failed for story ' + story.id + ': ' + detail,
          {
            retryAfterSeconds: storyGateRetryDelaySeconds(attempts),
            attempts,
            storyId: story.id,
            cause: error,
          },
        );
      }
      await claimGuard?.assertHeld();

      const approved = decision.verdict === 'good';
      const affected = await this.storyRepo.nativeUpdate(guard, {
        status: approved ? 'approved' : 'parked',
        parkedReason: approved ? null : 'gate_failed',
        qualityScore: decision.score,
        qualityVerdict: decision.verdict,
        qualityReason: decision.reason,
        qualityReasonCodes: reasonCodes,
        reporterSuitable:
          story.kind === 'news_roundup' && decision.reporterSuitable === true,
        gatePromptVersion: STORY_GATE_PROMPT_VERSION,
        gatedAt: evaluatedAt,
        gatedVersion: story.materialVersion,
        updatedAt: evaluatedAt,
      });
      if (affected === 0) {
        result.skipped += 1;
      } else if (approved) {
        result.approved += 1;
      } else {
        result.gateFailed += 1;
      }
    }

    return result;
  }

  private imageInputEnabled(): boolean {
    const raw = this.config?.get<string>('GATE_LLM_IMAGE_INPUT')?.trim();
    return (
      raw !== undefined &&
      ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase())
    );
  }

  private async loadItems(
    channelId: string,
    storyIds: string[],
  ): Promise<Map<string, StoryItem[]>> {
    const byStory = new Map<string, StoryItem[]>();
    if (storyIds.length === 0) return byStory;
    const wanted = new Set(storyIds);
    const items = await this.storyItemRepo.find(
      {
        channelId,
        storyId: { $in: storyIds },
        suppressed: false,
      },
      { orderBy: { position: 'asc' } },
    );
    for (const item of items) {
      if (
        item.channelId !== channelId ||
        item.suppressed ||
        !wanted.has(item.storyId)
      ) {
        continue;
      }
      const existing = byStory.get(item.storyId);
      if (existing) existing.push(item);
      else byStory.set(item.storyId, [item]);
    }
    for (const list of byStory.values()) {
      list.sort((left, right) => left.position - right.position);
    }
    return byStory;
  }
}
