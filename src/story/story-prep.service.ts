import { randomUUID } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';
import { ContentContract } from '../content/content.contract';
import type { ContentItem } from '../content/types/content-item.types';
import type { SourceRef } from '../content/types/source.types';
import { Story } from './entities/story.entity';
import { StoryItem } from './entities/story-item.entity';
import type { StoryMatch } from './entities/story-match.entity';
import {
  StoryItemSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import type { PrepareStoriesInput } from './story.contract';
import {
  STORY_LOOKBACK_HOURS,
  STORY_RAW_WINDOW_DAYS,
  STORY_USE_BY_HOURS,
} from './story.constants';
import {
  contentItemFromStoryItem,
  storyItemPayloadFromContentItem,
} from './story-item.mapper';
import { StoryMatchService } from './story-match.service';
import type { StoryKind, StoryStatus } from './types/story.types';
import { itemKey, pairKey } from './grouping/pair-key';
import {
  itemText,
  normalizeText,
  textHash,
  wordShingles,
} from './grouping/text';
import { minhashNearDuplicate } from './grouping/minhash';
import { simhashNearDuplicate } from './grouping/simhash';
import { matchExactIdentity } from './grouping/exact-identity';
import { matchPerceptualImageEvidence } from './grouping/perceptual-evidence';
import { matchOcrImageEvidence } from './grouping/ocr-evidence';
import { matchLocalFeatureImageEvidence } from './grouping/local-feature-evidence';
import { GROUPING_CONSTANTS } from './grouping/constants';
import {
  GROUPING_METHOD_VERSION,
  type GroupingMethod,
  type MatchEvidence,
} from './grouping/match.types';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const CANDIDATE_STATUSES: StoryStatus[] = ['open', 'approved', 'held', 'aired'];
const METHOD_PRIORITY: Record<GroupingMethod, number> = {
  exact: 4,
  image: 3,
  minhash: 2,
  simhash: 1,
};

/** A complete negative outcome is reusable only when every matcher refused. */
const NEGATIVE_CACHE_METHODS: readonly GroupingMethod[] = [
  'exact',
  'image',
  'minhash',
  'simhash',
];

/** Counts returned by one story-preparation pass. */
export interface StoryPrepResult {
  /** Raw items returned for the sources before any filtering. */
  itemsScanned: number;
  /** Raw items skipped because this channel already stores the raw item. */
  itemsSkipped: number;
  /** New raw items attached to a story (existing or created this pass). */
  itemsIncluded: number;
  /** New raw items stored suppressed on a held or cooling-down aired story. */
  itemsSuppressed: number;
  /** New stories seeded during this pass. */
  storiesCreated: number;
  /** Approved stories reopened to open by a new included item. */
  storiesReopened: number;
  /** Positive story-match evidence rows recorded through StoryMatchService. */
  matchesRecorded: number;
  /** Fresh pair comparisons whose four negative method rows were recorded. */
  negativeComparisonsRecorded: number;
  /** Pair comparisons answered from the current-version evidence cache. */
  cachedComparisonsReused: number;
}

interface ItemFeatures {
  readonly item: ContentItem;
  readonly key: string;
  readonly textHash: string | null;
  readonly shingles: ReadonlySet<string>;
}

interface PrepCandidate {
  readonly story: Story;
  readonly kind: StoryKind;
  readonly suppressionOnly: boolean;
  nextPosition: number;
  readonly features: ItemFeatures[];
}

interface CandidateMatch {
  readonly candidate: PrepCandidate;
  readonly other: ItemFeatures;
  readonly evidence: MatchEvidence;
}

type CachedPairOutcome =
  | { kind: 'positive'; evidence: MatchEvidence }
  | { kind: 'negative' }
  | { kind: 'missing' };

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sourceKey(ref: SourceRef): string {
  return `${ref.kind}:${ref.id}`;
}

function dedupeSources(sources: readonly SourceRef[]): SourceRef[] {
  const seen = new Set<string>();
  const unique: SourceRef[] = [];
  for (const source of sources) {
    const key = sourceKey(source);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ kind: source.kind, id: source.id });
  }
  return unique;
}

function storyKindForItem(item: ContentItem): StoryKind {
  if (item.kind === 'reddit_post') return 'call_in';
  if (item.kind === 'rss_article') return 'news_roundup';
  throw new Error('Unsupported story item kind');
}

function useByFor(kind: StoryKind, publishedAt: Date): Date {
  return new Date(publishedAt.getTime() + STORY_USE_BY_HOURS[kind] * HOUR_MS);
}

function contentItemScore(item: ContentItem): number | null {
  const value = (item as ContentItem & { score?: unknown }).score;
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function sourceNameFor(
  item: ContentItem,
  names: ReadonlyMap<string, string>,
): string {
  const listed = names.get(sourceKey(item.source))?.trim();
  return listed ? listed : item.source.id;
}

function describeItem(item: ContentItem): ItemFeatures {
  const text = itemText(item);
  const normalized = normalizeText(text);
  return {
    item,
    key: itemKey(item.kind, item.itemId),
    textHash: normalized.length > 0 ? textHash(text) : null,
    shingles: wordShingles(text),
  };
}

function evidenceStage(method: GroupingMethod): number {
  return method === 'minhash' || method === 'simhash' ? 1 : 2;
}

function compareEvidence(left: MatchEvidence, right: MatchEvidence): number {
  const stage = evidenceStage(right.method) - evidenceStage(left.method);
  if (stage !== 0) return stage;
  const leftScore = left.score ?? Number.NEGATIVE_INFINITY;
  const rightScore = right.score ?? Number.NEGATIVE_INFINITY;
  if (leftScore !== rightScore) return rightScore - leftScore;
  return METHOD_PRIORITY[right.method] - METHOD_PRIORITY[left.method];
}

function bestEvidence(
  evidences: readonly (MatchEvidence | null)[],
): MatchEvidence | null {
  let best: MatchEvidence | null = null;
  for (const evidence of evidences) {
    if (evidence === null) continue;
    if (best === null || compareEvidence(evidence, best) < 0) {
      best = evidence;
    }
  }
  return best;
}

function exactTextEvidence(
  left: ItemFeatures,
  right: ItemFeatures,
): MatchEvidence | null {
  if (left.textHash === null || right.textHash === null) return null;
  if (left.textHash !== right.textHash) return null;
  return {
    method: 'exact',
    score: 1,
    sameStory: true,
    methodVersion: GROUPING_METHOD_VERSION,
  };
}

function nearDuplicateEvidence(
  left: ItemFeatures,
  right: ItemFeatures,
): MatchEvidence | null {
  const minhash = minhashNearDuplicate(left.shingles, right.shingles);
  if (minhash.verified) {
    return {
      method: 'minhash',
      score: minhash.jaccard,
      sameStory: true,
      methodVersion: GROUPING_METHOD_VERSION,
    };
  }
  const simhash = simhashNearDuplicate(left.shingles, right.shingles);
  if (simhash.nearDuplicate) {
    return {
      method: 'simhash',
      score: 1 - simhash.hammingDistance / GROUPING_CONSTANTS.text.simhash.bits,
      sameStory: true,
      methodVersion: GROUPING_METHOD_VERSION,
    };
  }
  return null;
}

function pairMatchEvidence(
  left: ItemFeatures,
  right: ItemFeatures,
): MatchEvidence | null {
  if (left.item.kind !== right.item.kind) return null;
  const identity = matchExactIdentity(left.item, right.item);
  const exact = bestEvidence([identity, exactTextEvidence(left, right)]);
  if (exact !== null) return exact;
  const nearDuplicate = nearDuplicateEvidence(left, right);
  if (nearDuplicate !== null) return nearDuplicate;
  const perceptual = matchPerceptualImageEvidence(left.item, right.item);
  if (perceptual !== null) return perceptual;
  const ocr = matchOcrImageEvidence(left.item, right.item);
  if (ocr !== null) return ocr;
  return matchLocalFeatureImageEvidence(left.item, right.item);
}

function compareCandidateMatches(
  left: CandidateMatch,
  right: CandidateMatch,
): number {
  const evidence = compareEvidence(left.evidence, right.evidence);
  if (evidence !== 0) return evidence;
  const other = compareStrings(left.other.key, right.other.key);
  if (other !== 0) return other;
  return compareStrings(left.candidate.story.id, right.candidate.story.id);
}

function pairKeyForFeatures(left: ItemFeatures, right: ItemFeatures): string {
  return pairKey(
    { kind: left.item.kind, itemId: left.item.itemId },
    { kind: right.item.kind, itemId: right.item.itemId },
  );
}

function evidenceFromRow(row: StoryMatch): MatchEvidence {
  return {
    method: row.method,
    score: row.score,
    sameStory: true,
    methodVersion: row.methodVersion,
  };
}

function cachedOutcome(
  left: ItemFeatures,
  right: ItemFeatures,
  rows: readonly StoryMatch[],
): CachedPairOutcome {
  if (left.item.kind !== right.item.kind) return { kind: 'missing' };
  const relevant = rows.filter(
    (row) =>
      row.methodVersion === GROUPING_METHOD_VERSION &&
      row.leftKind === left.item.kind &&
      row.rightKind === right.item.kind,
  );
  let best: StoryMatch | null = null;
  for (const row of relevant) {
    if (!row.sameStory) continue;
    if (
      best === null ||
      compareEvidence(evidenceFromRow(row), evidenceFromRow(best)) < 0
    ) {
      best = row;
    }
  }
  if (best !== null) {
    return { kind: 'positive', evidence: evidenceFromRow(best) };
  }
  const completeNegative = NEGATIVE_CACHE_METHODS.every((method) =>
    relevant.some((row) => row.method === method && row.sameStory === false),
  );
  return completeNegative ? { kind: 'negative' } : { kind: 'missing' };
}

function compareIncomingItems(left: ContentItem, right: ContentItem): number {
  const time = right.publishedAt.getTime() - left.publishedAt.getTime();
  if (time !== 0) return time;
  return compareStrings(
    itemKey(left.kind, left.itemId),
    itemKey(right.kind, right.itemId),
  );
}

/**
 * Snapshots new raw items for a channel and groups them into stories using the
 * locked exact/near-duplicate pipeline. It never runs the quality gate, touches
 * channel rows, or picks and holds stories; StoryContract wires those around it.
 */
@Injectable()
export class StoryPrepService {
  constructor(
    private readonly em: EntityManager,
    private readonly contentContract: ContentContract,
    @Optional()
    private readonly storyMatchService?: StoryMatchService,
  ) {}

  async prepareStories(
    input: PrepareStoriesInput,
    now: Date = new Date(),
  ): Promise<StoryPrepResult> {
    const at = new Date(now.getTime());
    const guard = input.claimGuard;
    await guard?.assertHeld();
    const sources = dedupeSources(input.sources);
    const since = new Date(at.getTime() - STORY_RAW_WINDOW_DAYS * DAY_MS);
    const [contentItems, listedSources] = await Promise.all([
      this.contentContract.listItemsForSources(sources, since),
      this.contentContract.listSources(),
    ]);
    const sourceNames = new Map<string, string>();
    for (const source of listedSources) {
      sourceNames.set(sourceKey(source), source.name);
    }

    return this.em.transactional(async (tx) => {
      await guard?.assertHeld();
      const storyRepo = tx.getRepository(StorySchema);
      const storyItemRepo = tx.getRepository(StoryItemSchema);
      const existingItems = await storyItemRepo.find({
        channelId: input.channelId,
      });
      const knownKeys = new Set<string>();
      const itemsByStory = new Map<string, StoryItem[]>();
      for (const item of existingItems) {
        if (item.channelId !== input.channelId) continue;
        knownKeys.add(itemKey(item.itemKind, item.itemId));
        const list = itemsByStory.get(item.storyId);
        if (list) list.push(item);
        else itemsByStory.set(item.storyId, [item]);
      }
      for (const list of itemsByStory.values()) {
        list.sort((left, right) => left.position - right.position);
      }

      const existingStories = await storyRepo.find({
        channelId: input.channelId,
        status: { $in: CANDIDATE_STATUSES },
      });
      const lookbackStart = new Date(
        at.getTime() - STORY_LOOKBACK_HOURS * HOUR_MS,
      );
      const candidates: PrepCandidate[] = [];
      for (const story of existingStories) {
        if (story.channelId !== input.channelId) continue;
        let eligible = false;
        if (story.status === 'open' || story.status === 'approved') {
          eligible = story.createdAt.getTime() >= lookbackStart.getTime();
        } else if (story.status === 'held') {
          eligible = true;
        } else if (story.status === 'aired') {
          const cooldownUntil = story.cooldownUntil;
          eligible =
            cooldownUntil !== null && cooldownUntil.getTime() > at.getTime();
        }
        if (!eligible) continue;
        const storyItems = itemsByStory.get(story.id) ?? [];
        const features = storyItems
          .filter((item) => !item.suppressed)
          .map((item) => describeItem(contentItemFromStoryItem(item)));
        const maxPosition = storyItems.reduce(
          (max, item) => Math.max(max, item.position),
          -1,
        );
        candidates.push({
          story,
          kind: story.kind,
          suppressionOnly: story.status === 'held' || story.status === 'aired',
          nextPosition: maxPosition + 1,
          features,
        });
      }

      const cachedRowsByPair = new Map<string, StoryMatch[]>();
      if (this.storyMatchService) {
        const rows = await this.storyMatchService.listForVersion(
          GROUPING_METHOD_VERSION,
          { em: tx },
        );
        for (const row of rows) {
          const current = cachedRowsByPair.get(row.pairKey);
          if (current) current.push(row);
          else cachedRowsByPair.set(row.pairKey, [row]);
        }
      }

      const result: StoryPrepResult = {
        itemsScanned: contentItems.length,
        itemsSkipped: 0,
        itemsIncluded: 0,
        itemsSuppressed: 0,
        storiesCreated: 0,
        storiesReopened: 0,
        matchesRecorded: 0,
        negativeComparisonsRecorded: 0,
        cachedComparisonsReused: 0,
      };
      const sortedItems = [...contentItems].sort(compareIncomingItems);
      let dirty = false;

      for (const item of sortedItems) {
        await guard?.assertHeld();
        if (item.kind === 'reddit_post' && item.material.postKind === 'video') {
          result.itemsSkipped += 1;
          continue;
        }
        const key = itemKey(item.kind, item.itemId);
        if (knownKeys.has(key)) {
          result.itemsSkipped += 1;
          continue;
        }
        const features = describeItem(item);
        const kind = storyKindForItem(item);
        let best: CandidateMatch | null = null;
        for (const candidate of candidates) {
          if (candidate.kind !== kind) continue;
          for (const other of candidate.features) {
            const cacheKey = pairKeyForFeatures(features, other);
            const cached = cachedOutcome(
              features,
              other,
              cachedRowsByPair.get(cacheKey) ?? [],
            );
            let evidence: MatchEvidence;
            if (cached.kind === 'positive') {
              evidence = cached.evidence;
              result.cachedComparisonsReused += 1;
            } else if (cached.kind === 'negative') {
              result.cachedComparisonsReused += 1;
              continue;
            } else {
              const computed = pairMatchEvidence(features, other);
              if (computed === null) {
                result.negativeComparisonsRecorded +=
                  await this.recordNegativeEvidence(tx, at, features, other);
                continue;
              }
              evidence = computed;
              result.matchesRecorded += await this.recordEvidence(
                tx,
                at,
                item,
                other,
                computed,
              );
            }
            const match: CandidateMatch = { candidate, other, evidence };
            if (best === null || compareCandidateMatches(match, best) < 0) {
              best = match;
            }
          }
        }

        knownKeys.add(key);
        if (best === null) {
          const story = new Story(
            input.channelId,
            kind,
            'open',
            item.title,
            useByFor(kind, item.publishedAt),
            randomUUID(),
            at,
            at,
          );
          const firstItem = this.snapshotItem(
            input.channelId,
            story.id,
            item,
            0,
            false,
            at,
            sourceNames,
          );
          tx.persist(story);
          await tx.flush();
          tx.persist(firstItem);
          dirty = true;
          candidates.push({
            story,
            kind,
            suppressionOnly: false,
            nextPosition: 1,
            features: [features],
          });
          result.storiesCreated += 1;
          result.itemsIncluded += 1;
          continue;
        }

        if (best.candidate.suppressionOnly) {
          const position = best.candidate.nextPosition;
          const suppressedItem = this.snapshotItem(
            input.channelId,
            best.candidate.story.id,
            item,
            position,
            true,
            at,
            sourceNames,
          );
          tx.persist(suppressedItem);
          best.candidate.nextPosition = position + 1;
          dirty = true;
          result.itemsSuppressed += 1;
          continue;
        }

        const candidate = best.candidate;
        const story = candidate.story;
        const position = candidate.nextPosition;
        const storyItem = this.snapshotItem(
          input.channelId,
          story.id,
          item,
          position,
          false,
          at,
          sourceNames,
        );
        tx.persist(storyItem);
        candidate.nextPosition = position + 1;
        candidate.features.push(features);
        if (story.status === 'approved') {
          story.status = 'open';
          result.storiesReopened += 1;
        }
        story.materialVersion = story.materialVersion + 1;
        const proposedUseBy = useByFor(story.kind, item.publishedAt);
        if (proposedUseBy.getTime() > story.useByAt.getTime()) {
          story.useByAt = proposedUseBy;
        }
        story.updatedAt = at;
        dirty = true;
        result.itemsIncluded += 1;
      }

      if (dirty) {
        await guard?.assertHeld();
        await tx.flush();
      }
      await guard?.assertHeld();
      return result;
    });
  }

  private snapshotItem(
    channelId: string,
    storyId: string,
    item: ContentItem,
    position: number,
    suppressed: boolean,
    addedAt: Date,
    sourceNames: ReadonlyMap<string, string>,
  ): StoryItem {
    const storyItem = new StoryItem(
      channelId,
      storyId,
      item.kind,
      item.itemId,
      item.source.kind,
      item.source.id,
      sourceNameFor(item, sourceNames),
      item.title,
      item.url,
      item.publishedAt,
      storyItemPayloadFromContentItem(item),
      position,
      randomUUID(),
      addedAt,
    );
    storyItem.author = item.author;
    storyItem.score = contentItemScore(item);
    storyItem.suppressed = suppressed;
    return storyItem;
  }

  private async recordEvidence(
    tx: EntityManager,
    now: Date,
    item: ContentItem,
    other: ItemFeatures,
    evidence: MatchEvidence,
  ): Promise<number> {
    if (!this.storyMatchService) return 0;
    await this.storyMatchService.recordEvidence(
      {
        leftKind: item.kind,
        leftItemId: item.itemId,
        rightKind: other.item.kind,
        rightItemId: other.item.itemId,
        method: evidence.method,
        methodVersion: evidence.methodVersion,
        score: evidence.score,
        sameStory: evidence.sameStory,
      },
      { em: tx, now },
    );
    return 1;
  }

  /** Persist refusal by each matcher so the next pass can reuse the pair. */
  private async recordNegativeEvidence(
    tx: EntityManager,
    now: Date,
    left: ItemFeatures,
    right: ItemFeatures,
  ): Promise<number> {
    if (!this.storyMatchService) return 0;
    for (const method of NEGATIVE_CACHE_METHODS) {
      await this.storyMatchService.recordEvidence(
        {
          leftKind: left.item.kind,
          leftItemId: left.item.itemId,
          rightKind: right.item.kind,
          rightItemId: right.item.itemId,
          method,
          methodVersion: GROUPING_METHOD_VERSION,
          score: null,
          sameStory: false,
        },
        { em: tx, now },
      );
    }
    return 1;
  }
}
