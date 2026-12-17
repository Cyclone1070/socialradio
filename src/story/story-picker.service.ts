import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { LockMode } from '@mikro-orm/core';
import { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';
import type {
  CommitAiredInput,
  PickForSlotInput,
  ReleaseHoldsInput,
} from './story.contract';
import { STORY_COOLDOWN_HOURS, STORY_USE_BY_HOURS } from './story.constants';
import { tokenize } from './grouping/text';
import type {
  RedditStoryItemPayload,
  RssStoryItemPayload,
  SlotPick,
  SlotPickResult,
  StoryItemMaterial,
  StoryMaterial,
} from './types/story.types';

const HOUR_MS = 60 * 60 * 1000;
const MAX_RECENT_CALL_IN_AIRED = 2;

/**
 * Picker-only title-token Jaccard threshold for treating a candidate as the
 * same theme as either of the last two aired call-in stories. This is separate
 * from grouping thresholds and never participates in story membership.
 */
export const STORY_PICK_THEME_REPEAT_THRESHOLD = 0.5;
export const STORY_PICK_SOURCE_REPEAT_PENALTY = 0.25;
export const STORY_PICK_THEME_REPEAT_PENALTY = 0.25;

export type StoryPickRng = () => number;
export const DEFAULT_STORY_PICK_RNG: StoryPickRng = Math.random;
export const STORY_PICK_RNG = Symbol('STORY_PICK_RNG');

/** Typed conflict for a hold/lifecycle transition that no longer matches. */
export class StoryHoldConflictError extends Error {
  constructor(
    message: string,
    readonly storyId?: string,
  ) {
    super(message);
    this.name = 'StoryHoldConflictError';
  }
}

interface AiredCallInHistory {
  readonly titleTokenSets: ReadonlyArray<ReadonlySet<string>>;
  readonly sourceKeys: ReadonlySet<string>;
}

interface Candidate {
  readonly story: Story;
  readonly items: StoryItem[];
  readonly sourceKeys: ReadonlySet<string>;
}

interface WeightedCandidate {
  readonly candidate: Candidate;
  readonly weight: number;
  readonly penalized: boolean;
}

function sourceKey(kind: string, id: string): string {
  return `${kind}:${id}`;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function titleSimilarity(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): number {
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) {
    if (right.has(token)) intersection += 1;
  }
  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function itemMaterial(item: StoryItem): StoryItemMaterial {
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
  if (item.itemKind === 'reddit_post') {
    return {
      ...base,
      itemKind: 'reddit_post',
      payload: item.payload as RedditStoryItemPayload,
    };
  }
  return {
    ...base,
    itemKind: 'rss_article',
    payload: item.payload as RssStoryItemPayload,
  };
}

function sortedIncludedItems(items: readonly StoryItem[]): StoryItem[] {
  return items
    .filter((item) => !item.suppressed)
    .sort((left, right) => left.position - right.position);
}

/**
 * Picks approved stories for one slot, manages claim-scoped holds and owns the
 * story-side transitions for append rollback and script rejection.
 */
@Injectable()
export class StoryPickerService {
  constructor(
    @InjectRepository(StorySchema)
    private readonly storyRepo: EntityRepository<Story>,
    @InjectRepository(StoryItemSchema)
    private readonly storyItemRepo: EntityRepository<StoryItem>,
    private readonly em: EntityManager,
    @Optional()
    @Inject(STORY_PICK_RNG)
    private readonly rng: StoryPickRng = DEFAULT_STORY_PICK_RNG,
  ) {}

  async pickForSlot(
    input: PickForSlotInput,
    now: Date = new Date(),
  ): Promise<SlotPickResult> {
    const at = new Date(now.getTime());
    const history: AiredCallInHistory =
      input.slot.kind === 'call_in'
        ? await this.loadRecentCallInHistory(input.channelId)
        : {
            titleTokenSets: [],
            sourceKeys: new Set<string>(),
          };

    return this.em.transactional(async (tx) => {
      const storyRepo = tx.getRepository(StorySchema);
      const storyItemRepo = tx.getRepository(StoryItemSchema);

      // The hold token is the channel buffer claim. Locking the channel row
      // first serializes picks and prevents a stale run from clearing or taking
      // holds after another run has taken the claim.
      const channelRepo = tx.getRepository(ChannelSchema);
      const channel = await channelRepo.findOne(
        { id: input.channelId },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (!channel) {
        throw new StoryHoldConflictError(
          `Channel ${input.channelId} is not available for story picking`,
        );
      }
      if (channel.bufferClaimId !== input.holdToken) {
        throw new StoryHoldConflictError(
          `Buffer claim ${input.holdToken} no longer owns channel ${input.channelId}`,
        );
      }

      await this.releaseStaleClaimHolds(
        storyRepo,
        input.channelId,
        input.holdToken,
        at,
      );

      const initial = await storyRepo.find(
        {
          channelId: input.channelId,
          kind: input.slot.kind,
          status: 'approved',
          useByAt: { $gt: at },
        },
        { fields: ['id'] },
      );
      if (initial.length === 0) return { stories: [] };

      const locked = await storyRepo.find(
        {
          id: { $in: initial.map((story) => story.id) },
          channelId: input.channelId,
          kind: input.slot.kind,
          status: 'approved',
          useByAt: { $gt: at },
        },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (locked.length === 0) return { stories: [] };

      const fetchedItems = await storyItemRepo.find(
        {
          channelId: input.channelId,
          storyId: { $in: locked.map((story) => story.id) },
          suppressed: false,
        },
        { orderBy: { position: 'asc' } },
      );
      const itemsByStory = new Map<string, StoryItem[]>();
      for (const item of fetchedItems) {
        if (item.channelId !== input.channelId || item.suppressed) continue;
        const existing = itemsByStory.get(item.storyId) ?? [];
        existing.push(item);
        itemsByStory.set(item.storyId, existing);
      }

      const candidates = this.eligibleCandidates(
        input.slot,
        input.channelId,
        locked,
        itemsByStory,
        at,
      );
      if (candidates.length === 0) return { stories: [] };

      const selected =
        input.slot.kind === 'call_in'
          ? this.selectCallIn(candidates, history, at)
          : this.selectNews(candidates, input.slot);
      if (selected.length === 0) return { stories: [] };

      for (const candidate of selected) {
        const updated = await storyRepo.nativeUpdate(
          {
            id: candidate.story.id,
            channelId: input.channelId,
            kind: input.slot.kind,
            status: 'approved',
            useByAt: { $gt: at },
          },
          {
            status: 'held',
            heldBySlotId: input.slot.id,
            heldByClaimId: input.holdToken,
            heldAt: at,
            updatedAt: at,
          },
        );
        if (updated !== 1) {
          throw new StoryHoldConflictError(
            `Story ${candidate.story.id} is no longer pickable`,
            candidate.story.id,
          );
        }
      }

      const stories: StoryMaterial[] = selected.map((candidate) => ({
        id: candidate.story.id,
        kind: candidate.story.kind,
        title: candidate.story.title,
        score: candidate.story.qualityScore,
        items: candidate.items.map(itemMaterial),
      }));

      let reporterStoryId: string | undefined;
      if (input.slot.kind === 'news_roundup' && input.slot.allowFieldReporter) {
        const suitable = selected.find(
          (candidate) => candidate.story.reporterSuitable === true,
        );
        if (suitable) reporterStoryId = suitable.story.id;
      }

      return reporterStoryId === undefined
        ? { stories }
        : { stories, reporterStoryId };
    });
  }

  /**
   * Releases held stories that belong to this claim token. Stories held by a
   * different token, already approved, or not listed are left untouched; a call
   * with no matching rows is an idempotent no-op and does not throw.
   */
  async releaseHolds(
    input: ReleaseHoldsInput,
    now: Date = new Date(),
  ): Promise<void> {
    const storyIds = [...new Set(input.storyIds)];
    if (storyIds.length === 0) return;
    const at = new Date(now.getTime());
    await this.em.transactional(async (tx) => {
      const storyRepo = tx.getRepository(StorySchema);
      await storyRepo.nativeUpdate(
        {
          id: { $in: storyIds },
          status: 'held',
          heldByClaimId: input.holdToken,
        },
        {
          status: 'approved',
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          parkedReason: null,
          updatedAt: at,
        },
      );
    });
  }

  /**
   * Uses the caller's EntityManager so the channel append transaction owns the
   * story write. Validates every story before writing; a duplicate id, missing
   * story, wrong channel/status/token, or lost conditional update throws
   * StoryHoldConflictError and the caller rolls the transaction back.
   */
  async commitAired(
    input: CommitAiredInput,
    em: EntityManager,
    now: Date = new Date(),
  ): Promise<void> {
    if (input.stories.length === 0) return;

    const seen = new Set<string>();
    for (const entry of input.stories) {
      if (seen.has(entry.storyId)) {
        throw new StoryHoldConflictError(
          `Duplicate story id in commit: ${entry.storyId}`,
          entry.storyId,
        );
      }
      seen.add(entry.storyId);
    }

    const at = new Date(now.getTime());
    const storyRepo = em.getRepository(StorySchema);
    const storyIds = input.stories.map((entry) => entry.storyId);
    const found = await storyRepo.find({ id: { $in: storyIds } });
    const byId = new Map(found.map((story) => [story.id, story]));

    for (const entry of input.stories) {
      const story = byId.get(entry.storyId);
      if (!story) {
        throw new StoryHoldConflictError(
          `Story ${entry.storyId} is not held by ${input.holdToken}`,
          entry.storyId,
        );
      }
      if (story.channelId !== input.channelId) {
        throw new StoryHoldConflictError(
          `Story ${entry.storyId} belongs to another channel`,
          entry.storyId,
        );
      }
      if (story.status !== 'held' || story.heldByClaimId !== input.holdToken) {
        throw new StoryHoldConflictError(
          `Story ${entry.storyId} is not held by ${input.holdToken}`,
          entry.storyId,
        );
      }
    }

    const cooldownUntil = new Date(
      at.getTime() + STORY_COOLDOWN_HOURS * HOUR_MS,
    );
    for (const entry of input.stories) {
      const updated = await storyRepo.nativeUpdate(
        {
          id: entry.storyId,
          channelId: input.channelId,
          status: 'held',
          heldByClaimId: input.holdToken,
        },
        {
          status: 'aired',
          airedAt: at,
          airedSegmentId: input.segmentId,
          cooldownUntil,
          reporterPiece: entry.reporterPiece,
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: at,
        },
      );
      if (updated !== 1) {
        throw new StoryHoldConflictError(
          `Story ${entry.storyId} is no longer held by ${input.holdToken}`,
          entry.storyId,
        );
      }
    }
  }

  /**
   * Applies one script rejection to each story. Approved stories and held
   * stories whose claim matches holdToken are mutated; other held, parked,
   * aired, open or unknown rows are left untouched. The second rejection parks
   * the story as writer_rejected without changing gated_version. Duplicate ids
   * in one call count once.
   */
  async parkAfterScriptRejection(
    storyIds: string[],
    holdToken?: string,
    now: Date = new Date(),
  ): Promise<void> {
    const ids = [...new Set(storyIds)];
    if (ids.length === 0) return;
    const at = new Date(now.getTime());

    await this.em.transactional(async (tx) => {
      const storyRepo = tx.getRepository(StorySchema);
      const stories = await storyRepo.find(
        { id: { $in: ids } },
        { orderBy: { id: 'asc' } },
      );

      for (const story of stories) {
        const previousCount = story.scriptRejectionCount;
        const nextCount = previousCount + 1;
        const matchedApproved = story.status === 'approved';
        const matchedHeld =
          story.status === 'held' &&
          holdToken !== undefined &&
          story.heldByClaimId === holdToken;
        if (!matchedApproved && !matchedHeld) continue;

        const releaseFields = {
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: at,
        };
        const parkedData = {
          status: 'parked' as const,
          parkedReason: 'writer_rejected' as const,
          scriptRejectionCount: nextCount,
          ...releaseFields,
        };
        const approvedData = {
          status: 'approved' as const,
          parkedReason: null,
          scriptRejectionCount: nextCount,
          ...releaseFields,
        };

        if (matchedApproved) {
          await storyRepo.nativeUpdate(
            {
              id: story.id,
              status: 'approved',
              scriptRejectionCount: previousCount,
            },
            nextCount >= 2 ? parkedData : approvedData,
          );
        } else if (holdToken !== undefined) {
          await storyRepo.nativeUpdate(
            {
              id: story.id,
              status: 'held',
              heldByClaimId: holdToken,
              scriptRejectionCount: previousCount,
            },
            nextCount >= 2 ? parkedData : approvedData,
          );
        }
      }
    });
  }

  private async releaseStaleClaimHolds(
    storyRepo: EntityRepository<Story>,
    channelId: string,
    holdToken: string,
    now: Date,
  ): Promise<void> {
    const release = {
      status: 'approved' as const,
      heldBySlotId: null,
      heldByClaimId: null,
      heldAt: null,
      parkedReason: null,
      updatedAt: now,
    };
    await storyRepo.nativeUpdate(
      {
        channelId,
        status: 'held',
        heldByClaimId: { $ne: holdToken },
      },
      release,
    );
    await storyRepo.nativeUpdate(
      {
        channelId,
        status: 'held',
        heldByClaimId: null,
      },
      release,
    );
  }

  private async loadRecentCallInHistory(
    channelId: string,
  ): Promise<AiredCallInHistory> {
    const recent = await this.storyRepo.find(
      {
        channelId,
        kind: 'call_in',
        status: 'aired',
      },
      {
        orderBy: { airedAt: 'desc' },
        limit: MAX_RECENT_CALL_IN_AIRED,
      },
    );
    if (recent.length === 0) {
      return { titleTokenSets: [], sourceKeys: new Set<string>() };
    }

    const items = await this.storyItemRepo.find({
      channelId,
      storyId: { $in: recent.map((story) => story.id) },
      suppressed: false,
    });
    const sourceKeys = new Set<string>();
    for (const item of items) {
      if (item.channelId !== channelId || item.suppressed) continue;
      sourceKeys.add(sourceKey(item.sourceKind, item.sourceId));
    }
    return {
      titleTokenSets: recent.map((story) => new Set(tokenize(story.title))),
      sourceKeys,
    };
  }

  private eligibleCandidates(
    slot: SlotPick,
    channelId: string,
    stories: readonly Story[],
    itemsByStory: ReadonlyMap<string, readonly StoryItem[]>,
    now: Date,
  ): Candidate[] {
    const allowedSources = new Set(
      slot.sources.map((ref) => sourceKey(ref.kind, ref.id)),
    );
    const expectedItemKind =
      slot.kind === 'call_in' ? 'reddit_post' : 'rss_article';
    const expectedSourceKind = slot.kind === 'call_in' ? 'reddit' : 'rss';
    const candidates: Candidate[] = [];

    for (const story of stories) {
      if (
        story.channelId !== channelId ||
        story.kind !== slot.kind ||
        story.status !== 'approved' ||
        story.useByAt.getTime() <= now.getTime()
      ) {
        continue;
      }
      const items = sortedIncludedItems(itemsByStory.get(story.id) ?? []);
      if (items.length === 0) continue;
      const itemsMatch = items.every(
        (item) =>
          item.channelId === channelId &&
          item.itemKind === expectedItemKind &&
          item.sourceKind === expectedSourceKind &&
          allowedSources.has(sourceKey(item.sourceKind, item.sourceId)),
      );
      if (!itemsMatch) continue;
      candidates.push({
        story,
        items,
        sourceKeys: new Set(
          items.map((item) => sourceKey(item.sourceKind, item.sourceId)),
        ),
      });
    }
    return candidates;
  }

  private selectCallIn(
    candidates: readonly Candidate[],
    history: AiredCallInHistory,
    now: Date,
  ): Candidate[] {
    const windowMs = STORY_USE_BY_HOURS.call_in * HOUR_MS;
    const weighted: WeightedCandidate[] = candidates.map((candidate) => {
      const repeatSource = [...candidate.sourceKeys].some((key) =>
        history.sourceKeys.has(key),
      );
      const candidateTitle = new Set(tokenize(candidate.story.title));
      const repeatTheme = history.titleTokenSets.some(
        (tokens) =>
          titleSimilarity(candidateTitle, tokens) >
          STORY_PICK_THEME_REPEAT_THRESHOLD,
      );
      const quality = Math.max(0, candidate.story.qualityScore ?? 0) + 1;
      const freshness = clamp01(
        (candidate.story.useByAt.getTime() - now.getTime()) / windowMs,
      );
      let weight = quality * (1 + freshness);
      if (repeatSource) weight *= STORY_PICK_SOURCE_REPEAT_PENALTY;
      if (repeatTheme) weight *= STORY_PICK_THEME_REPEAT_PENALTY;
      return {
        candidate,
        weight,
        penalized: repeatSource || repeatTheme,
      };
    });

    const clean = weighted.filter((entry) => !entry.penalized);
    const pool = (clean.length > 0 ? clean : weighted).sort((left, right) =>
      left.candidate.story.id.localeCompare(right.candidate.story.id),
    );
    if (pool.length === 0) return [];

    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    if (!(total > 0)) return [pool[0].candidate];
    const random = this.rng();
    const bounded = Number.isFinite(random)
      ? Math.min(1 - Number.EPSILON, Math.max(0, random))
      : 0;
    let target = bounded * total;
    for (const entry of pool) {
      target -= entry.weight;
      if (target < 0) return [entry.candidate];
    }
    return [pool[pool.length - 1].candidate];
  }

  private selectNews(
    candidates: readonly Candidate[],
    slot: SlotPick,
  ): Candidate[] {
    const limit = Math.max(0, Math.floor(slot.storyCount));
    if (limit === 0) return [];

    const remaining = [...candidates];
    const selected: Candidate[] = [];
    const pickedBySource = new Map<string, number>();

    while (selected.length < limit) {
      const eligible = remaining.filter((candidate) => {
        if (slot.maxItemsPerSource === null) return true;
        return [...candidate.sourceKeys].every(
          (key) =>
            (pickedBySource.get(key) ?? 0) + 1 <= slot.maxItemsPerSource!,
        );
      });
      if (eligible.length === 0) break;

      eligible.sort((left, right) =>
        this.compareNewsCandidates(left, right, pickedBySource),
      );
      const chosen = eligible[0];
      selected.push(chosen);
      for (const key of chosen.sourceKeys) {
        pickedBySource.set(key, (pickedBySource.get(key) ?? 0) + 1);
      }
      const index = remaining.indexOf(chosen);
      if (index !== -1) remaining.splice(index, 1);
    }

    return selected;
  }

  private compareNewsCandidates(
    left: Candidate,
    right: Candidate,
    pickedBySource: ReadonlyMap<string, number>,
  ): number {
    const freshness =
      right.story.useByAt.getTime() - left.story.useByAt.getTime();
    if (freshness !== 0) return freshness;

    const quality =
      (right.story.qualityScore ?? 0) - (left.story.qualityScore ?? 0);
    if (quality !== 0) return quality;

    const sourceRepetition = (candidate: Candidate): number => {
      let total = 0;
      for (const key of candidate.sourceKeys) {
        total += pickedBySource.get(key) ?? 0;
      }
      return total;
    };
    const mix = sourceRepetition(left) - sourceRepetition(right);
    if (mix !== 0) return mix;

    return left.story.id.localeCompare(right.story.id);
  }
}
