import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository, EntityManager } from '@mikro-orm/postgresql';
import { LockMode } from '@mikro-orm/core';
import { Channel } from './entities/channel.entity';
import { Slot, SLOT_KINDS, type SlotKind } from './entities/slot.entity';
import { SlotSource } from './entities/slot-source.entity';
import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { ContentContract } from '../content/content.contract';
import {
  expectedSourceKindForSlotKind,
  SOURCE_KINDS,
  type ContentSlotKind,
  type SourceKind,
  type SourceRef,
} from '../content/types/source.types';
import { assertChannelOwner, type ChannelActor } from './channel.service';
import {
  toLineupResponse,
  type LineupResponseDto,
  type LineupSlotWithSources,
} from './dto/lineup-response.dto';
import { createServiceLogger } from '../infrastructure/logging/logging.module';

export type LineupRng = () => number;
export const DEFAULT_LINEUP_RNG: LineupRng = Math.random;
export const LINEUP_RNG = Symbol('LINEUP_RNG');

export interface LoopSlotEntry {
  position: number;
  kind: SlotKind;
}

export interface LineupSlotInput {
  kind: string;
  durationSeconds: number;
  storyCount?: number | null;
  focus?: string | null;
  allowFieldReporter?: boolean | null;
  maxItemsPerSource?: number | null;
  sources: Array<{ kind: string; id: string }>;
}

export interface LineupInput {
  slots: LineupSlotInput[];
}

export interface NextSlotResult {
  slot: LineupResponseDto['slots'][number];
  cursor: number;
  nextCursor: number | null;
  loopOrder: number[];
}

interface NormalizedSlotInput {
  kind: ContentSlotKind;
  durationSeconds: number;
  storyCount: number;
  focus: string | null;
  allowFieldReporter: boolean;
  maxItemsPerSource: number | null;
  sources: SourceRef[];
}

const MAX_SHUFFLE_REROLLS = 32;

function sourceRefKey(ref: SourceRef): string {
  return `${ref.kind}:${ref.id}`;
}

function sourceRefFromSlotSource(source: SlotSource): SourceRef | null {
  const id = source.redditSourceId ?? source.rssFeedId;
  if (!id) return null;
  return { kind: source.sourceKind, id };
}

function uniqueSourceRefs(sources: readonly SlotSource[]): SourceRef[] {
  const byKey = new Map<string, SourceRef>();
  for (const source of sources) {
    const ref = sourceRefFromSlotSource(source);
    if (ref && !byKey.has(sourceRefKey(ref))) byKey.set(sourceRefKey(ref), ref);
  }
  return [...byKey.values()].sort(
    (left, right) =>
      left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id),
  );
}

function fisherYates(positions: readonly number[], rng: LineupRng): number[] {
  const order = [...positions];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const random = rng();
    const bounded = Number.isFinite(random)
      ? Math.min(1, Math.max(0, random))
      : 0;
    const j = Math.min(i, Math.floor(bounded * (i + 1)));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function sameKindSequence(
  order: readonly number[],
  kindByPosition: ReadonlyMap<number, SlotKind>,
  avoid: readonly SlotKind[],
): boolean {
  if (order.length !== avoid.length) return false;
  return order.every(
    (position, index) => kindByPosition.get(position) === avoid[index],
  );
}

function swapDifferentKinds(
  order: readonly number[],
  kindByPosition: ReadonlyMap<number, SlotKind>,
): number[] | null {
  for (let i = 0; i < order.length; i += 1) {
    for (let j = i + 1; j < order.length; j += 1) {
      if (kindByPosition.get(order[i]) !== kindByPosition.get(order[j])) {
        const swapped = [...order];
        [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
        return swapped;
      }
    }
  }
  return null;
}

/**
 * Fisher-Yates shuffle of slot positions. When the result would repeat the
 * previous loop's kind sequence and another ordering exists, re-roll.
 */
export function shuffleLoopOrder(
  slots: readonly LoopSlotEntry[],
  rng: LineupRng = DEFAULT_LINEUP_RNG,
  avoidKindSequence?: readonly SlotKind[] | null,
): number[] {
  if (slots.length === 0) return [];
  const positions = slots
    .map((entry) => entry.position)
    .sort((left, right) => left - right);
  const kindByPosition = new Map(
    slots.map((entry) => [entry.position, entry.kind] as const),
  );
  const avoid =
    avoidKindSequence && avoidKindSequence.length > 0
      ? avoidKindSequence
      : null;
  let order = fisherYates(positions, rng);
  if (!avoid) return order;
  if (new Set(slots.map((entry) => entry.kind)).size <= 1) return order;

  for (let attempt = 0; attempt < MAX_SHUFFLE_REROLLS; attempt += 1) {
    if (!sameKindSequence(order, kindByPosition, avoid)) {
      return order;
    }
    order = fisherYates(positions, rng);
  }
  return swapDifferentKinds(order, kindByPosition) ?? order;
}

function normalizeSlotInput(
  input: LineupSlotInput,
  index: number,
): NormalizedSlotInput {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException(`slots[${index}] must be an object`);
  }
  const kind = input.kind;
  if (!SLOT_KINDS.includes(kind as SlotKind)) {
    throw new BadRequestException('Invalid slot kind');
  }
  const normalizedKind = kind as ContentSlotKind;

  const durationSeconds = input.durationSeconds;
  if (
    typeof durationSeconds !== 'number' ||
    !Number.isInteger(durationSeconds) ||
    durationSeconds < 1 ||
    durationSeconds > 7200
  ) {
    throw new BadRequestException(
      'durationSeconds must be an integer between 1 and 7200',
    );
  }

  const storyCount = input.storyCount ?? 1;
  if (
    typeof storyCount !== 'number' ||
    !Number.isInteger(storyCount) ||
    storyCount < 1 ||
    storyCount > 5
  ) {
    throw new BadRequestException(
      'storyCount must be an integer between 1 and 5',
    );
  }

  const allowFieldReporter = input.allowFieldReporter ?? false;
  if (typeof allowFieldReporter !== 'boolean') {
    throw new BadRequestException('allowFieldReporter must be a boolean');
  }

  if (normalizedKind === 'call_in') {
    if (storyCount !== 1) {
      throw new BadRequestException('call_in slots require storyCount = 1');
    }
    if (allowFieldReporter) {
      throw new BadRequestException(
        'call_in slots require allowFieldReporter = false',
      );
    }
  }

  let focus: string | null = null;
  if (input.focus !== undefined && input.focus !== null) {
    if (typeof input.focus !== 'string') {
      throw new BadRequestException('focus must be a string or null');
    }
    const trimmed = input.focus.trim();
    focus = trimmed ? trimmed : null;
  }

  let maxItemsPerSource: number | null = null;
  if (
    input.maxItemsPerSource !== undefined &&
    input.maxItemsPerSource !== null
  ) {
    const value = input.maxItemsPerSource;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      throw new BadRequestException(
        'maxItemsPerSource must be null or an integer >= 1',
      );
    }
    maxItemsPerSource = value;
  }

  if (!Array.isArray(input.sources) || input.sources.length === 0) {
    throw new BadRequestException('A slot requires at least one source');
  }
  const sources: SourceRef[] = [];
  const seen = new Set<string>();
  for (const raw of input.sources) {
    if (!raw || typeof raw !== 'object') {
      throw new BadRequestException('Invalid source reference');
    }
    if (!SOURCE_KINDS.includes(raw.kind as SourceKind)) {
      throw new BadRequestException('Invalid source kind');
    }
    if (typeof raw.id !== 'string' || !raw.id.trim()) {
      throw new BadRequestException('Source reference requires an id');
    }
    const ref: SourceRef = {
      kind: raw.kind as SourceKind,
      id: raw.id.trim(),
    };
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) {
      throw new BadRequestException('Duplicate source refs in a slot');
    }
    seen.add(key);
    sources.push(ref);
  }

  return {
    kind: normalizedKind,
    durationSeconds,
    storyCount,
    focus,
    allowFieldReporter,
    maxItemsPerSource,
    sources,
  };
}

@Injectable()
export class LineupService {
  private readonly logger = createServiceLogger(LineupService.name);

  constructor(
    @InjectRepository(ChannelSchema)
    private readonly channelRepo: EntityRepository<Channel>,
    @InjectRepository(SlotSchema)
    private readonly slotRepo: EntityRepository<Slot>,
    @InjectRepository(SlotSourceSchema)
    private readonly slotSourceRepo: EntityRepository<SlotSource>,
    private readonly em: EntityManager,
    private readonly contentContract: ContentContract,
    @Optional()
    @Inject(LINEUP_RNG)
    private readonly rng: LineupRng = DEFAULT_LINEUP_RNG,
  ) {}

  async getLineup(
    channelId: string,
    actor: ChannelActor,
  ): Promise<LineupResponseDto> {
    const { response } = await this.loadLineup(channelId, actor);
    return response;
  }

  async replaceLineup(
    channelId: string,
    input: LineupInput,
    actor: ChannelActor,
  ): Promise<LineupResponseDto> {
    const outcome = await this.em.transactional(async (tx) => {
      const channelRepo = tx.getRepository(ChannelSchema);
      const slotRepo = tx.getRepository(SlotSchema);
      const slotSourceRepo = tx.getRepository(SlotSourceSchema);
      const channel = await channelRepo.findOne(
        { id: channelId },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (!channel) {
        throw new NotFoundException('Channel not found');
      }
      assertChannelOwner(channel.ownerId, actor);

      const requestedSlots = (input as { slots?: unknown } | null)?.slots;
      if (!Array.isArray(requestedSlots)) {
        throw new BadRequestException('slots must be an array');
      }
      const normalized = (requestedSlots as LineupSlotInput[]).map(
        (slot, index) => normalizeSlotInput(slot, index),
      );

      for (const slot of normalized) {
        await this.contentContract.validateSources(slot.kind, slot.sources);
        const expected = expectedSourceKindForSlotKind(slot.kind);
        if (slot.sources.some((ref) => ref.kind !== expected)) {
          throw new BadRequestException(
            `A ${slot.kind} slot requires ${expected} sources`,
          );
        }
      }

      const existingSlots = await slotRepo.find({ channelId });
      const previousSources =
        existingSlots.length > 0
          ? await slotSourceRepo.find({
              slotId: { $in: existingSlots.map((slot) => slot.id) },
            })
          : [];
      const previousSequence = this.previousKindSequence(
        channel,
        existingSlots,
      );

      const loopOrder =
        normalized.length === 0
          ? null
          : shuffleLoopOrder(
              normalized.map((slot, index) => ({
                position: index + 1,
                kind: slot.kind,
              })),
              this.rng,
              previousSequence,
            );
      const nextSlotPosition = loopOrder ? loopOrder[0] : 1;

      if (existingSlots.length > 0) {
        tx.remove(existingSlots);
        await tx.flush();
      }

      const createdSlots: Slot[] = [];
      for (const [index, slotInput] of normalized.entries()) {
        const slot = new Slot(
          slotInput.kind,
          index + 1,
          slotInput.durationSeconds,
          channelId,
        );
        slot.storyCount = slotInput.storyCount;
        slot.focus = slotInput.focus;
        slot.allowFieldReporter = slotInput.allowFieldReporter;
        slot.maxItemsPerSource = slotInput.maxItemsPerSource;
        tx.persist(slot);
        createdSlots.push(slot);
      }
      if (createdSlots.length > 0) {
        await tx.flush();
      }

      const slotsWithSources: LineupSlotWithSources[] = createdSlots.map(
        (slot, index) => {
          const sources = normalized[index].sources.map((ref) => {
            const source = new SlotSource(slot.id, ref.kind, ref.id);
            tx.persist(source);
            return source;
          });
          return { slot, sources };
        },
      );

      channel.loopOrder = loopOrder;
      channel.nextSlotPosition = nextSlotPosition;
      await tx.flush();

      const response = toLineupResponse({
        channelId,
        slots: slotsWithSources,
        loopOrder,
        nextSlotPosition,
      });
      const previousKeys = new Set(
        previousSources.map((source) => {
          const ref = sourceRefFromSlotSource(source);
          return ref ? sourceRefKey(ref) : null;
        }),
      );
      const attached = new Map<string, SourceRef>();
      for (const slot of normalized) {
        for (const ref of slot.sources) {
          const key = sourceRefKey(ref);
          if (!previousKeys.has(key) && !attached.has(key)) {
            attached.set(key, ref);
          }
        }
      }
      const newlyAttached = [...attached.values()].sort(
        (left, right) =>
          left.kind.localeCompare(right.kind) ||
          left.id.localeCompare(right.id),
      );
      return { response, newlyAttached };
    });

    for (const ref of outcome.newlyAttached) {
      try {
        await this.contentContract.ensureCollected(ref);
      } catch (err: unknown) {
        this.logger.warn(
          { channelId, ref, err },
          'failed to trigger collection for newly attached source',
        );
      }
    }

    return outcome.response;
  }

  /** Every source referenced by any slot, deduplicated across channels. */
  async listAttachedSources(): Promise<SourceRef[]> {
    return uniqueSourceRefs(await this.slotSourceRepo.find({}));
  }

  async nextSlot(
    channelId: string,
    cursor?: number | null,
  ): Promise<NextSlotResult | null> {
    const { channel, response } = await this.loadLineup(channelId);
    if (response.slots.length === 0) return null;

    const effectiveOrder =
      response.loopOrder && response.loopOrder.length > 0
        ? response.loopOrder
        : response.slots
            .map((slot) => slot.position)
            .sort((left, right) => left - right);
    const target = cursor ?? channel.nextSlotPosition;
    const slot = response.slots.find((entry) => entry.position === target);
    if (!slot) return null;
    const index = effectiveOrder.indexOf(target);
    if (index === -1) return null;
    const nextCursor =
      index < effectiveOrder.length - 1 ? effectiveOrder[index + 1] : null;
    return { slot, cursor: target, nextCursor, loopOrder: effectiveOrder };
  }

  /**
   * Makes sure the channel has a loop order before the first pick. A missing
   * order is generated from the current slots under the channel lock and
   * persisted, with the cursor pointing at its first entry.
   */
  async ensureLoopOrder(channelId: string): Promise<number[] | null> {
    return this.em.transactional(async (tx) => {
      const channelRepo = tx.getRepository(ChannelSchema);
      const slotRepo = tx.getRepository(SlotSchema);
      const channel = await channelRepo.findOne(
        { id: channelId },
        { lockMode: LockMode.PESSIMISTIC_WRITE },
      );
      if (!channel) {
        throw new NotFoundException('Channel not found');
      }
      const slots = await slotRepo.find(
        { channelId },
        { orderBy: { position: 'asc' } },
      );
      if (slots.length === 0) return null;
      const existing = channel.loopOrder;
      if (existing && existing.length > 0) return [...existing];

      const loopOrder = shuffleLoopOrder(
        slots.map((slot) => ({ position: slot.position, kind: slot.kind })),
        this.rng,
      );
      channel.loopOrder = loopOrder;
      channel.nextSlotPosition = loopOrder[0];
      await tx.flush();
      return [...loopOrder];
    });
  }

  private async loadLineup(
    channelId: string,
    actor?: ChannelActor,
  ): Promise<{ channel: Channel; response: LineupResponseDto }> {
    const channel = await this.channelRepo.findOne({ id: channelId });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    if (actor) {
      assertChannelOwner(channel.ownerId, actor);
    }
    const slots = await this.slotRepo.find(
      { channelId },
      { orderBy: { position: 'asc' } },
    );
    let sources: SlotSource[] = [];
    if (slots.length > 0) {
      sources = await this.slotSourceRepo.find({
        slotId: { $in: slots.map((slot) => slot.id) },
      });
    }
    const sourcesBySlot = new Map<string, SlotSource[]>();
    for (const source of sources) {
      const list = sourcesBySlot.get(source.slotId) ?? [];
      list.push(source);
      sourcesBySlot.set(source.slotId, list);
    }
    const response = toLineupResponse({
      channelId,
      slots: slots.map((slot) => ({
        slot,
        sources: sourcesBySlot.get(slot.id) ?? [],
      })),
      loopOrder: channel.loopOrder ?? null,
      nextSlotPosition: channel.nextSlotPosition,
    });
    return { channel, response };
  }

  private previousKindSequence(
    channel: Channel,
    existingSlots: readonly Slot[],
  ): SlotKind[] | null {
    const order = channel.loopOrder;
    if (!order || order.length === 0 || existingSlots.length === 0) {
      return null;
    }
    const kindByPosition = new Map(
      existingSlots.map((slot) => [slot.position, slot.kind] as const),
    );
    const sequence: SlotKind[] = [];
    for (const position of order) {
      const kind = kindByPosition.get(position);
      if (!kind) return null;
      sequence.push(kind);
    }
    return sequence;
  }
}
