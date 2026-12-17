import type { SourceKind } from '../../content/types/source.types';
import type { ContentSlotKind } from '../../content/types/source.types';
import { Slot } from '../entities/slot.entity';
import { SlotSource } from '../entities/slot-source.entity';

export class LineupSourceRefDto {
  kind: SourceKind;
  id: string;
}

export class LineupSlotDto {
  id: string;
  position: number;
  kind: ContentSlotKind;
  durationSeconds: number;
  storyCount: number;
  focus: string | null;
  allowFieldReporter: boolean;
  maxItemsPerSource: number | null;
  sources: LineupSourceRefDto[];
}

export class LineupResponseDto {
  channelId: string;
  slots: LineupSlotDto[];
  loopOrder: number[] | null;
  nextSlotPosition: number;
}

export interface LineupSlotWithSources {
  slot: Slot;
  sources: readonly SlotSource[];
}

export function toLineupSlotResponse(
  slot: Slot,
  sources: readonly SlotSource[],
): LineupSlotDto {
  const refs = sources
    .map((source) => {
      const id = source.redditSourceId ?? source.rssFeedId;
      if (!id) {
        throw new Error('SlotSource has no source id');
      }
      return { kind: source.sourceKind, id };
    })
    .sort(
      (left, right) =>
        left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id),
    );

  return {
    id: slot.id,
    position: slot.position,
    kind: slot.kind,
    durationSeconds: slot.durationSeconds,
    storyCount: slot.storyCount,
    focus: slot.focus,
    allowFieldReporter: slot.allowFieldReporter,
    maxItemsPerSource: slot.maxItemsPerSource,
    sources: refs,
  };
}

export function toLineupResponse(input: {
  channelId: string;
  slots: readonly LineupSlotWithSources[];
  loopOrder: readonly number[] | null;
  nextSlotPosition: number;
}): LineupResponseDto {
  return {
    channelId: input.channelId,
    slots: input.slots.map(({ slot, sources }) =>
      toLineupSlotResponse(slot, sources),
    ),
    loopOrder: input.loopOrder ? [...input.loopOrder] : null,
    nextSlotPosition: input.nextSlotPosition,
  };
}
