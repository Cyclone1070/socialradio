import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { StoryMatch } from './entities/story-match.entity';
import { StoryMatchSchema } from '../infrastructure/database/schemas/story.schema';
import { isUniqueViolation } from '../infrastructure/database/errors';
import { itemKey, pairKey } from './grouping/pair-key';
import type { StoryItemKind, StoryMatchMethod } from './types/story.types';

export interface StoryMatchItemRef {
  kind: StoryItemKind;
  itemId: string;
}

/** One comparison outcome to cache, keyed by the pair and method version. */
export interface RecordStoryMatchInput {
  leftKind: StoryItemKind;
  leftItemId: string;
  rightKind: StoryItemKind;
  rightItemId: string;
  method: StoryMatchMethod;
  methodVersion: string;
  score: number | null;
  sameStory: boolean;
}

export interface StoryMatchOptions {
  em?: EntityManager;
  now?: Date;
}

export interface ListStoryMatchesOptions {
  methodVersion?: string;
  em?: EntityManager;
}

function canonicalPair(input: RecordStoryMatchInput): {
  leftKind: StoryItemKind;
  leftItemId: string;
  rightKind: StoryItemKind;
  rightItemId: string;
  key: string;
} {
  const left = { kind: input.leftKind, itemId: input.leftItemId.trim() };
  const right = { kind: input.rightKind, itemId: input.rightItemId.trim() };
  const leftKey = itemKey(left.kind, left.itemId);
  const rightKey = itemKey(right.kind, right.itemId);
  const [first, second] = leftKey <= rightKey ? [left, right] : [right, left];
  return {
    leftKind: first.kind,
    leftItemId: first.itemId,
    rightKind: second.kind,
    rightItemId: second.itemId,
    key: pairKey(first, second),
  };
}

function canonicalPairKey(
  left: StoryMatchItemRef,
  right: StoryMatchItemRef,
): string {
  return pairKey(
    { kind: left.kind, itemId: left.itemId.trim() },
    { kind: right.kind, itemId: right.itemId.trim() },
  );
}

/**
 * Grouping-evidence cache over the story_match table. It records comparison
 * outcomes for calibration and reuse; grouping never depends on a row being
 * present because a missing comparison is recomputed by the caller.
 */
@Injectable()
export class StoryMatchService {
  constructor(
    @InjectRepository(StoryMatchSchema)
    private readonly matchRepo: EntityRepository<StoryMatch>,
    private readonly em: EntityManager,
  ) {}

  async recordEvidence(
    input: RecordStoryMatchInput,
    options: StoryMatchOptions = {},
  ): Promise<StoryMatch> {
    const manager = options.em ?? this.em;
    const repo = options.em
      ? options.em.getRepository(StoryMatchSchema)
      : this.matchRepo;
    const pair = canonicalPair(input);
    const lookup = {
      pairKey: pair.key,
      method: input.method,
      methodVersion: input.methodVersion,
    };
    const existing = await repo.findOne(lookup);
    if (existing) {
      existing.score = input.score;
      existing.sameStory = input.sameStory;
      await manager.flush();
      return existing;
    }

    const match = new StoryMatch(
      pair.key,
      pair.leftKind,
      pair.leftItemId,
      pair.rightKind,
      pair.rightItemId,
      input.method,
      input.score,
      input.sameStory,
      input.methodVersion,
      options.now ?? new Date(),
    );
    manager.persist(match);
    try {
      await manager.flush();
    } catch (err: unknown) {
      if (!isUniqueViolation(err)) throw err;
      const raced = await repo.findOne(lookup);
      if (!raced) throw err;
      raced.score = input.score;
      raced.sameStory = input.sameStory;
      await manager.flush();
      return raced;
    }
    return match;
  }

  async listForPair(
    left: StoryMatchItemRef,
    right: StoryMatchItemRef,
    options: ListStoryMatchesOptions = {},
  ): Promise<StoryMatch[]> {
    const repo = options.em
      ? options.em.getRepository(StoryMatchSchema)
      : this.matchRepo;
    const where: { pairKey: string; methodVersion?: string } = {
      pairKey: canonicalPairKey(left, right),
    };
    if (options.methodVersion !== undefined) {
      where.methodVersion = options.methodVersion;
    }
    return repo.find(where);
  }

  /** Read every cached pair outcome for one grouping algorithm version. */
  async listForVersion(
    methodVersion: string,
    options: { em?: EntityManager } = {},
  ): Promise<StoryMatch[]> {
    const repo = options.em
      ? options.em.getRepository(StoryMatchSchema)
      : this.matchRepo;
    return repo.find({ methodVersion });
  }
}
