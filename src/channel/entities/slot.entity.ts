import { Collection } from '@mikro-orm/core';
import type { SlotSource } from './slot-source.entity';

export const SLOT_KINDS = ['call_in', 'news_roundup'] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];

function assertKindSettings(
  kind: SlotKind,
  storyCount: number | undefined,
  allowFieldReporter: boolean | undefined,
): void {
  if (kind !== 'call_in') return;
  if ((storyCount ?? 1) !== 1) {
    throw new Error('call_in slots require storyCount = 1');
  }
  if (allowFieldReporter ?? false) {
    throw new Error('call_in slots require allowFieldReporter = false');
  }
}

export class Slot {
  private _id!: string;
  private _channelId!: string;
  private _kind!: SlotKind;
  private _position!: number;
  private _durationSeconds!: number;
  private _storyCount = 1;
  private _focus: string | null = null;
  private _allowFieldReporter = false;
  private _maxItemsPerSource: number | null = null;
  private _sources = new Collection<SlotSource>(this);
  private _createdAt!: Date;
  private _updatedAt!: Date;

  constructor(
    kind?: SlotKind,
    position?: number,
    durationSeconds?: number,
    channelId?: string,
    id?: string,
    createdAt?: Date,
    updatedAt?: Date,
  ) {
    if (kind !== undefined) this.kind = kind;
    if (position !== undefined) this.position = position;
    if (durationSeconds !== undefined) this.durationSeconds = durationSeconds;
    if (channelId !== undefined) this.channelId = channelId;
    if (id !== undefined) this._id = id;
    if (createdAt !== undefined) this.createdAt = createdAt;
    if (updatedAt !== undefined) this.updatedAt = updatedAt;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get channelId(): string {
    return this._channelId;
  }

  set channelId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('Slot channelId cannot be empty');
    }
    this._channelId = trimmed;
  }

  get kind(): SlotKind {
    return this._kind;
  }

  set kind(value: SlotKind) {
    if (!SLOT_KINDS.includes(value)) {
      throw new Error('Invalid slot kind');
    }
    assertKindSettings(value, this._storyCount, this._allowFieldReporter);
    this._kind = value;
  }

  get position(): number {
    return this._position;
  }

  set position(value: number) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('Slot position must be an integer >= 1');
    }
    this._position = value;
  }

  get durationSeconds(): number {
    return this._durationSeconds;
  }

  set durationSeconds(value: number) {
    if (!Number.isInteger(value) || value <= 0 || value > 7200) {
      throw new Error('Slot durationSeconds must be > 0 and <= 7200');
    }
    this._durationSeconds = value;
  }

  get storyCount(): number {
    return this._storyCount;
  }

  set storyCount(value: number) {
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      throw new Error('Slot storyCount must be an integer between 1 and 5');
    }
    assertKindSettings(this._kind, value, this._allowFieldReporter);
    this._storyCount = value;
  }

  get focus(): string | null {
    return this._focus;
  }

  set focus(value: string | null) {
    if (value === null || value === undefined) {
      this._focus = null;
      return;
    }
    const trimmed = value.trim();
    this._focus = trimmed ? trimmed : null;
  }

  get allowFieldReporter(): boolean {
    return this._allowFieldReporter;
  }

  set allowFieldReporter(value: boolean) {
    assertKindSettings(this._kind, this._storyCount, value);
    this._allowFieldReporter = value;
  }

  get maxItemsPerSource(): number | null {
    return this._maxItemsPerSource;
  }

  set maxItemsPerSource(value: number | null) {
    if (value !== null && (!Number.isInteger(value) || value < 1)) {
      throw new Error('Slot maxItemsPerSource must be null or an integer >= 1');
    }
    this._maxItemsPerSource = value;
  }

  get sources(): Collection<SlotSource> {
    return this._sources;
  }

  private set sources(value: Collection<SlotSource>) {
    this._sources = value;
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  private set createdAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('Slot createdAt must be a valid Date');
      }
      this._createdAt = new Date(value.getTime());
    }
  }

  get updatedAt(): Date {
    return this._updatedAt
      ? new Date(this._updatedAt.getTime())
      : this._updatedAt;
  }

  private set updatedAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('Slot updatedAt must be a valid Date');
      }
      this._updatedAt = new Date(value.getTime());
    }
  }
}
