import {
  SOURCE_KINDS,
  type SourceKind,
} from '../../content/types/source.types';
import {
  STORY_ITEM_KINDS,
  type StoryItemKind,
  type StoryItemPayload,
} from '../types/story.types';

function copyDate(value: Date, name: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date`);
  }
  return new Date(value.getTime());
}

function clonePayload(payload: StoryItemPayload): StoryItemPayload {
  return structuredClone(payload);
}

export class StoryItem {
  private _id!: string;
  private _channelId!: string;
  private _storyId!: string;
  private _itemKind!: StoryItemKind;
  private _itemId!: string;
  private _sourceKind!: SourceKind;
  private _sourceId!: string;
  private _sourceName!: string;
  private _title!: string;
  private _url!: string;
  private _author: string | null = null;
  private _score: number | null = null;
  private _publishedAt!: Date;
  private _payload!: StoryItemPayload;
  private _suppressed = false;
  private _position!: number;
  private _addedAt!: Date;

  constructor(
    channelId?: string,
    storyId?: string,
    itemKind?: StoryItemKind,
    itemId?: string,
    sourceKind?: SourceKind,
    sourceId?: string,
    sourceName?: string,
    title?: string,
    url?: string,
    publishedAt?: Date,
    payload?: StoryItemPayload,
    position?: number,
    id?: string,
    addedAt?: Date,
  ) {
    if (channelId !== undefined) this.channelId = channelId;
    if (storyId !== undefined) this.storyId = storyId;
    if (itemKind !== undefined) this.itemKind = itemKind;
    if (itemId !== undefined) this.itemId = itemId;
    if (sourceKind !== undefined) this.sourceKind = sourceKind;
    if (sourceId !== undefined) this.sourceId = sourceId;
    if (sourceName !== undefined) this.sourceName = sourceName;
    if (title !== undefined) this.title = title;
    if (url !== undefined) this.url = url;
    if (publishedAt !== undefined) this.publishedAt = publishedAt;
    if (payload !== undefined) this.payload = payload;
    if (position !== undefined) this.position = position;
    if (id !== undefined) this._id = id;
    if (addedAt !== undefined) this.addedAt = addedAt;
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
      throw new Error('StoryItem channelId cannot be empty');
    }
    this._channelId = trimmed;
  }

  get storyId(): string {
    return this._storyId;
  }

  set storyId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryItem storyId cannot be empty');
    }
    this._storyId = trimmed;
  }

  get itemKind(): StoryItemKind {
    return this._itemKind;
  }

  set itemKind(value: StoryItemKind) {
    if (!STORY_ITEM_KINDS.includes(value)) {
      throw new Error('Invalid story item kind');
    }
    this._itemKind = value;
  }

  get itemId(): string {
    return this._itemId;
  }

  set itemId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryItem itemId cannot be empty');
    }
    this._itemId = trimmed;
  }

  get sourceKind(): SourceKind {
    return this._sourceKind;
  }

  set sourceKind(value: SourceKind) {
    if (!SOURCE_KINDS.includes(value)) {
      throw new Error('Invalid story item source kind');
    }
    this._sourceKind = value;
  }

  get sourceId(): string {
    return this._sourceId;
  }

  set sourceId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryItem sourceId cannot be empty');
    }
    this._sourceId = trimmed;
  }

  get sourceName(): string {
    return this._sourceName;
  }

  set sourceName(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryItem sourceName cannot be empty');
    }
    this._sourceName = trimmed;
  }

  get title(): string {
    return this._title;
  }

  set title(value: string) {
    this._title = value?.trim() ?? '';
  }

  get url(): string {
    return this._url;
  }

  set url(value: string) {
    this._url = value?.trim() ?? '';
  }

  get author(): string | null {
    return this._author;
  }

  set author(value: string | null) {
    if (value === null || value === undefined) {
      this._author = null;
      return;
    }
    const trimmed = value.trim();
    this._author = trimmed || null;
  }

  get score(): number | null {
    return this._score;
  }

  set score(value: number | null) {
    if (value === null || value === undefined) {
      this._score = null;
      return;
    }
    if (!Number.isInteger(value)) {
      throw new Error('StoryItem score must be an integer or null');
    }
    this._score = value;
  }

  get publishedAt(): Date {
    return this._publishedAt
      ? new Date(this._publishedAt.getTime())
      : this._publishedAt;
  }

  set publishedAt(value: Date) {
    this._publishedAt = copyDate(value, 'publishedAt');
  }

  get payload(): StoryItemPayload {
    return clonePayload(this._payload);
  }

  set payload(value: StoryItemPayload) {
    if (value === null || value === undefined || typeof value !== 'object') {
      throw new Error('StoryItem payload is required');
    }
    this._payload = clonePayload(value);
  }

  get suppressed(): boolean {
    return this._suppressed;
  }

  set suppressed(value: boolean) {
    this._suppressed = value;
  }

  get position(): number {
    return this._position;
  }

  set position(value: number) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('StoryItem position must be an integer >= 0');
    }
    this._position = value;
  }

  get addedAt(): Date {
    return this._addedAt ? new Date(this._addedAt.getTime()) : this._addedAt;
  }

  set addedAt(value: Date) {
    this._addedAt = copyDate(value, 'addedAt');
  }
}
