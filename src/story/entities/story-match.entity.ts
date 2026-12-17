import {
  STORY_ITEM_KINDS,
  STORY_MATCH_METHODS,
  type StoryItemKind,
  type StoryMatchMethod,
} from '../types/story.types';

function copyDate(value: Date, name: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date`);
  }
  return new Date(value.getTime());
}

export class StoryMatch {
  private _id!: string;
  private _pairKey!: string;
  private _leftKind!: StoryItemKind;
  private _leftItemId!: string;
  private _rightKind!: StoryItemKind;
  private _rightItemId!: string;
  private _method!: StoryMatchMethod;
  private _score: number | null = null;
  private _sameStory!: boolean;
  private _methodVersion!: string;
  private _createdAt!: Date;

  constructor(
    pairKey?: string,
    leftKind?: StoryItemKind,
    leftItemId?: string,
    rightKind?: StoryItemKind,
    rightItemId?: string,
    method?: StoryMatchMethod,
    score?: number | null,
    sameStory?: boolean,
    methodVersion?: string,
    createdAt?: Date,
    id?: string,
  ) {
    if (pairKey !== undefined) this.pairKey = pairKey;
    if (leftKind !== undefined) this.leftKind = leftKind;
    if (leftItemId !== undefined) this.leftItemId = leftItemId;
    if (rightKind !== undefined) this.rightKind = rightKind;
    if (rightItemId !== undefined) this.rightItemId = rightItemId;
    if (method !== undefined) this.method = method;
    if (score !== undefined) this.score = score;
    if (sameStory !== undefined) this.sameStory = sameStory;
    if (methodVersion !== undefined) this.methodVersion = methodVersion;
    if (createdAt !== undefined) this.createdAt = createdAt;
    if (id !== undefined) this._id = id;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get pairKey(): string {
    return this._pairKey;
  }

  set pairKey(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryMatch pairKey cannot be empty');
    }
    this._pairKey = trimmed;
  }

  get leftKind(): StoryItemKind {
    return this._leftKind;
  }

  set leftKind(value: StoryItemKind) {
    if (!STORY_ITEM_KINDS.includes(value)) {
      throw new Error('Invalid story match item kind');
    }
    this._leftKind = value;
  }

  get leftItemId(): string {
    return this._leftItemId;
  }

  set leftItemId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryMatch leftItemId cannot be empty');
    }
    this._leftItemId = trimmed;
  }

  get rightKind(): StoryItemKind {
    return this._rightKind;
  }

  set rightKind(value: StoryItemKind) {
    if (!STORY_ITEM_KINDS.includes(value)) {
      throw new Error('Invalid story match item kind');
    }
    this._rightKind = value;
  }

  get rightItemId(): string {
    return this._rightItemId;
  }

  set rightItemId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryMatch rightItemId cannot be empty');
    }
    this._rightItemId = trimmed;
  }

  get method(): StoryMatchMethod {
    return this._method;
  }

  set method(value: StoryMatchMethod) {
    if (!STORY_MATCH_METHODS.includes(value)) {
      throw new Error('Invalid story match method');
    }
    this._method = value;
  }

  get score(): number | null {
    return this._score;
  }

  set score(value: number | null) {
    if (value === null || value === undefined) {
      this._score = null;
      return;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error('StoryMatch score must be a finite number or null');
    }
    this._score = value;
  }

  get sameStory(): boolean {
    return this._sameStory;
  }

  set sameStory(value: boolean) {
    this._sameStory = value;
  }

  get methodVersion(): string {
    return this._methodVersion;
  }

  set methodVersion(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('StoryMatch methodVersion cannot be empty');
    }
    this._methodVersion = trimmed;
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  set createdAt(value: Date) {
    this._createdAt = copyDate(value, 'createdAt');
  }
}
