import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import type { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import type {
  CommitAiredInput,
  PickForSlotInput,
  PrepareStoriesInput,
  ReleaseHoldsInput,
  StoryContract,
  StoryListFilters,
  StoryListItem,
} from './story.contract';
import type {
  SlotPickResult,
  StoryData,
  StoryItemData,
  StoryKind,
  StoryStatus,
} from './types/story.types';
// These are constructor-injected Nest providers. They must be value imports
// so decorator metadata carries the classes, not Function, into the injector.
import { StoryPrepService } from './story-prep.service';
import { StoryGateService } from './story-gate.service';
import { StoryPickerService } from './story-picker.service';
import { StoryCleanupService } from './story-cleanup.service';

function copyDate(value: Date): Date {
  return new Date(value.getTime());
}

function copyNullableDate(value: Date | null): Date | null {
  return value instanceof Date ? new Date(value.getTime()) : null;
}

function toStoryData(story: Story): StoryData {
  return {
    id: story.id,
    channelId: story.channelId,
    kind: story.kind,
    status: story.status,
    title: story.title,
    materialVersion: story.materialVersion,
    gatedVersion: story.gatedVersion,
    gateAttempts: story.gateAttempts,
    qualityScore: story.qualityScore,
    qualityVerdict: story.qualityVerdict,
    qualityReason: story.qualityReason,
    qualityReasonCodes: story.qualityReasonCodes
      ? [...story.qualityReasonCodes]
      : null,
    reporterSuitable: story.reporterSuitable,
    gatePromptVersion: story.gatePromptVersion,
    gatedAt: copyNullableDate(story.gatedAt),
    useByAt: copyDate(story.useByAt),
    parkedReason: story.parkedReason,
    heldBySlotId: story.heldBySlotId,
    heldByClaimId: story.heldByClaimId,
    heldAt: copyNullableDate(story.heldAt),
    reporterPiece: story.reporterPiece,
    airedSegmentId: story.airedSegmentId,
    airedAt: copyNullableDate(story.airedAt),
    cooldownUntil: copyNullableDate(story.cooldownUntil),
    scriptRejectionCount: story.scriptRejectionCount,
    createdAt: copyDate(story.createdAt),
    updatedAt: copyDate(story.updatedAt),
  };
}

function toStoryItemData(item: StoryItem): StoryItemData {
  return {
    id: item.id,
    channelId: item.channelId,
    storyId: item.storyId,
    itemKind: item.itemKind,
    itemId: item.itemId,
    sourceKind: item.sourceKind,
    sourceId: item.sourceId,
    sourceName: item.sourceName,
    title: item.title,
    url: item.url,
    author: item.author,
    score: item.score,
    publishedAt: copyDate(item.publishedAt),
    payload: item.payload,
    suppressed: item.suppressed,
    position: item.position,
    addedAt: copyDate(item.addedAt),
  };
}

/**
 * The story slice facade. It wires grouping before the pass-driven quality
 * gate, delegates slot lifecycle calls to the picker, and exposes the admin
 * story read with its item snapshots.
 */
@Injectable()
export class StoryService implements StoryContract {
  constructor(
    private readonly prep: StoryPrepService,
    private readonly gate: StoryGateService,
    private readonly picker: StoryPickerService,
    private readonly cleanup: StoryCleanupService,
    @InjectRepository(StorySchema)
    private readonly storyRepo: EntityRepository<Story>,
    @InjectRepository(StoryItemSchema)
    private readonly storyItemRepo: EntityRepository<StoryItem>,
  ) {}

  async prepareStories(input: PrepareStoriesInput, now?: Date): Promise<void> {
    await this.prep.prepareStories(input, now);
    if (input.claimGuard) {
      await input.claimGuard.assertHeld();
      await this.gate.gateDueStories(input.channelId, now, input.claimGuard);
    } else {
      await this.gate.gateDueStories(input.channelId, now);
    }
  }

  async pickForSlot(input: PickForSlotInput): Promise<SlotPickResult> {
    return this.picker.pickForSlot(input);
  }

  async releaseHolds(input: ReleaseHoldsInput): Promise<void> {
    return this.picker.releaseHolds(input);
  }

  async commitAired(
    payload: CommitAiredInput,
    em: EntityManager,
  ): Promise<void> {
    return this.picker.commitAired(payload, em);
  }

  async parkAfterScriptRejection(
    storyIds: string[],
    holdToken?: string,
    now?: Date,
  ): Promise<void> {
    return this.picker.parkAfterScriptRejection(storyIds, holdToken, now);
  }

  async sweep(now?: Date): Promise<void> {
    await this.cleanup.sweep(now);
  }

  async listStories(
    channelId: string,
    filters: StoryListFilters,
  ): Promise<StoryListItem[]> {
    const where: {
      channelId: string;
      status?: StoryStatus;
      kind?: StoryKind;
    } = { channelId };
    if (filters.status !== undefined) where.status = filters.status;
    if (filters.kind !== undefined) where.kind = filters.kind;

    const stories = await this.storyRepo.find(where, {
      orderBy: { createdAt: 'desc', id: 'asc' },
    });
    if (stories.length === 0) return [];

    const orderedStories = [...stories].sort((left, right) => {
      const byCreatedAt = right.createdAt.getTime() - left.createdAt.getTime();
      if (byCreatedAt !== 0) return byCreatedAt;
      return left.id.localeCompare(right.id);
    });
    const storyIds = orderedStories.map((story) => story.id);
    const items = await this.storyItemRepo.find(
      { storyId: { $in: storyIds }, channelId },
      { orderBy: { position: 'asc', id: 'asc' } },
    );
    const itemsByStory = new Map<string, StoryItem[]>();
    for (const story of orderedStories) itemsByStory.set(story.id, []);
    for (const item of items) {
      if (item.channelId !== channelId) continue;
      const bucket = itemsByStory.get(item.storyId);
      if (bucket) bucket.push(item);
    }

    return orderedStories.map((story) => {
      const storyItems = [...(itemsByStory.get(story.id) ?? [])].sort(
        (left, right) => {
          if (left.position !== right.position) {
            return left.position - right.position;
          }
          return left.id.localeCompare(right.id);
        },
      );
      return {
        story: toStoryData(story),
        items: storyItems.map(toStoryItemData),
      };
    });
  }
}
