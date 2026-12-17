import {
  SOURCE_KINDS,
  type SourceKind,
} from '../../content/types/source.types';

function normalizeNullableId(
  value: string | null | undefined,
  name: string,
): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`${name} cannot be empty`);
  }
  return trimmed;
}

export class SlotSource {
  private _id!: string;
  private _slotId!: string;
  private _sourceKind!: SourceKind;
  private _redditSourceId: string | null = null;
  private _rssFeedId: string | null = null;

  constructor(
    slotId?: string,
    sourceKind?: SourceKind,
    sourceId?: string,
    id?: string,
  ) {
    if (id !== undefined) {
      this._id = id;
    }
    if (slotId !== undefined) {
      this.slotId = slotId;
    }
    if (sourceKind !== undefined) {
      this.sourceKind = sourceKind;
    }
    if (sourceId !== undefined) {
      if (this._sourceKind === 'reddit') {
        this.redditSourceId = sourceId;
      } else if (this._sourceKind === 'rss') {
        this.rssFeedId = sourceId;
      } else {
        throw new Error(
          'SlotSource sourceKind must be set before its source id',
        );
      }
    }
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get slotId(): string {
    return this._slotId;
  }

  set slotId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('SlotSource slotId cannot be empty');
    }
    this._slotId = trimmed;
  }

  get sourceKind(): SourceKind {
    return this._sourceKind;
  }

  set sourceKind(value: SourceKind) {
    if (!SOURCE_KINDS.includes(value)) {
      throw new Error('Invalid source kind');
    }
    if (value === 'reddit' && this._rssFeedId != null) {
      throw new Error('SlotSource sourceKind must match the set source id');
    }
    if (value === 'rss' && this._redditSourceId != null) {
      throw new Error('SlotSource sourceKind must match the set source id');
    }
    this._sourceKind = value;
  }

  get redditSourceId(): string | null {
    return this._redditSourceId;
  }

  set redditSourceId(value: string | null) {
    const normalized = normalizeNullableId(value, 'SlotSource redditSourceId');
    if (normalized !== null) {
      if (this._sourceKind !== undefined && this._sourceKind !== 'reddit') {
        throw new Error('SlotSource sourceKind must match the set source id');
      }
      if (this._rssFeedId != null) {
        throw new Error('SlotSource must reference exactly one source');
      }
    }
    this._redditSourceId = normalized;
  }

  get rssFeedId(): string | null {
    return this._rssFeedId;
  }

  set rssFeedId(value: string | null) {
    const normalized = normalizeNullableId(value, 'SlotSource rssFeedId');
    if (normalized !== null) {
      if (this._sourceKind !== undefined && this._sourceKind !== 'rss') {
        throw new Error('SlotSource sourceKind must match the set source id');
      }
      if (this._redditSourceId != null) {
        throw new Error('SlotSource must reference exactly one source');
      }
    }
    this._rssFeedId = normalized;
  }
}
