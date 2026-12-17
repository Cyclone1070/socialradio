import { Injectable } from '@nestjs/common';
import { LockMode } from '@mikro-orm/core';
import { EntityManager } from '@mikro-orm/postgresql';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { ArticleSchema } from '../infrastructure/database/schemas/content.schema';
import { STORY_RAW_WINDOW_DAYS, STORY_RETENTION_DAYS } from './story.constants';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Counts of rows changed by one story-only sweep. */
export interface StoryCleanupResult {
  parkedStale: number;
  releasedHeldMissingSlot: number;
  parkedHeldMissingSlotStale: number;
  purgedStoryItems: number;
  purgedAiredStories: number;
  purgedRssArticles: number;
}

/**
 * Story-only cleanup: parks stale open/approved stories, repairs held stories
 * whose slot was deleted, purges aired stories past retention and deletes RSS
 * articles older than the raw-content window. It never touches channel rows,
 * and it does not invent a retention window for parked stories.
 */
@Injectable()
export class StoryCleanupService {
  constructor(private readonly em: EntityManager) {}

  async sweep(now: Date = new Date()): Promise<StoryCleanupResult> {
    const at = new Date(now.getTime());
    const retentionCutoff = new Date(
      at.getTime() - STORY_RETENTION_DAYS * DAY_MS,
    );
    const rawCutoff = new Date(at.getTime() - STORY_RAW_WINDOW_DAYS * DAY_MS);

    return this.em.transactional(async (tx) => {
      const storyRepo = tx.getRepository(StorySchema);
      const storyItemRepo = tx.getRepository(StoryItemSchema);
      const articleRepo = tx.getRepository(ArticleSchema);

      const purgedRssArticles = await articleRepo.nativeDelete({
        publishedAt: { $lt: rawCutoff },
      });

      const parkedStale = await storyRepo.nativeUpdate(
        {
          status: { $in: ['open', 'approved'] },
          useByAt: { $lte: at },
        },
        {
          status: 'parked',
          parkedReason: 'stale',
          updatedAt: at,
        },
      );

      const releasedHeldMissingSlot = await storyRepo.nativeUpdate(
        {
          status: 'held',
          heldBySlotId: null,
          useByAt: { $gt: at },
        },
        {
          status: 'approved',
          parkedReason: null,
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: at,
        },
      );

      const parkedHeldMissingSlotStale = await storyRepo.nativeUpdate(
        {
          status: 'held',
          heldBySlotId: null,
          useByAt: { $lte: at },
        },
        {
          status: 'parked',
          parkedReason: 'stale',
          heldBySlotId: null,
          heldByClaimId: null,
          heldAt: null,
          updatedAt: at,
        },
      );

      const expiredAired = await storyRepo.find(
        {
          status: 'aired',
          airedAt: { $lt: retentionCutoff },
        },
        {
          fields: ['id'],
          lockMode: LockMode.PESSIMISTIC_WRITE,
        },
      );
      const expiredIds = expiredAired.map((story) => story.id);
      let purgedStoryItems = 0;
      let purgedAiredStories = 0;
      if (expiredIds.length > 0) {
        purgedStoryItems = await storyItemRepo.nativeDelete({
          storyId: { $in: expiredIds },
        });
        purgedAiredStories = await storyRepo.nativeDelete({
          id: { $in: expiredIds },
          status: 'aired',
          airedAt: { $lt: retentionCutoff },
        });
      }

      return {
        parkedStale,
        releasedHeldMissingSlot,
        parkedHeldMissingSlotStale,
        purgedStoryItems,
        purgedAiredStories,
        purgedRssArticles,
      };
    });
  }
}
