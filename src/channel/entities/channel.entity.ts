import { Collection } from '@mikro-orm/core';

export interface SubredditRef {
  id: string;
  name: string;
}

export interface PostRef {
  id: string;
}

function copyNullableDate(value: Date | null, name: string): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date or null`);
  }
  return new Date(value.getTime());
}

export class Channel {
  private _id!: string;
  private _name!: string;
  private _visibility: 'public' | 'private' = 'public';
  private _ownerId: string | null = null;
  private _currentSegmentId: string | null = null;
  private _currentPlayOrder: number | null = null;
  private _playheadStartedAt: Date | null = null;
  private _lastActiveAt: Date | null = null;
  private _bufferClaimId: string | null = null;
  private _bufferClaimedAt: Date | null = null;
  private _nextSlotPosition = 1;
  private _loopOrder: number[] | null = null;
  private _storyClaimId: string | null = null;
  private _storyClaimedAt: Date | null = null;
  private _storyRetryAt: Date | null = null;
  private _reporterVoiceId: string | null = null;
  private _subreddits = new Collection<SubredditRef>(this);
  private _completedPosts = new Collection<PostRef>(this);
  private _createdAt!: Date;

  constructor(
    name?: string,
    visibility?: 'public' | 'private',
    ownerId?: string | null,
    id?: string,
    createdAt?: Date,
  ) {
    if (name !== undefined) {
      this.name = name;
    }
    if (visibility !== undefined) {
      this.visibility = visibility;
    }
    if (ownerId !== undefined) {
      this.ownerId = ownerId;
    }
    if (id !== undefined) {
      this._id = id;
    }
    if (createdAt !== undefined) {
      this._createdAt = createdAt;
    }
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get name(): string {
    return this._name;
  }

  set name(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('Channel name cannot be empty');
    }
    this._name = trimmed;
  }

  get visibility(): 'public' | 'private' {
    return this._visibility;
  }

  set visibility(value: 'public' | 'private') {
    if (value !== 'public' && value !== 'private') {
      throw new Error('Invalid visibility');
    }
    this._visibility = value;
  }

  get ownerId(): string | null {
    return this._ownerId;
  }

  set ownerId(value: string | null) {
    if (value !== null && value !== undefined) {
      const trimmed = value.trim();
      if (!trimmed) {
        throw new Error('ownerId cannot be empty');
      }
      this._ownerId = trimmed;
    } else {
      this._ownerId = null;
    }
  }

  get currentSegmentId(): string | null {
    return this._currentSegmentId;
  }

  set currentSegmentId(value: string | null) {
    if (value !== null && value !== undefined) {
      const trimmed = value.trim();
      if (!trimmed) {
        throw new Error('currentSegmentId cannot be empty');
      }
      this._currentSegmentId = trimmed;
    } else {
      this._currentSegmentId = null;
    }
  }

  get currentPlayOrder(): number | null {
    return this._currentPlayOrder;
  }

  set currentPlayOrder(value: number | null) {
    if (value !== null) {
      if (!Number.isInteger(value) || value < 1) {
        throw new Error('currentPlayOrder must be an integer >= 1');
      }
    }
    this._currentPlayOrder = value;
  }

  get playheadStartedAt(): Date | null {
    return this._playheadStartedAt
      ? new Date(this._playheadStartedAt.getTime())
      : null;
  }

  set playheadStartedAt(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('playheadStartedAt must be a valid Date or null');
      }
      this._playheadStartedAt = new Date(value.getTime());
    } else {
      this._playheadStartedAt = null;
    }
  }

  get lastActiveAt(): Date | null {
    return this._lastActiveAt ? new Date(this._lastActiveAt.getTime()) : null;
  }

  set lastActiveAt(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('lastActiveAt must be a valid Date or null');
      }
      this._lastActiveAt = new Date(value.getTime());
    } else {
      this._lastActiveAt = null;
    }
  }

  get bufferClaimId(): string | null {
    return this._bufferClaimId;
  }

  set bufferClaimId(value: string | null) {
    this._bufferClaimId = value;
  }

  get bufferClaimedAt(): Date | null {
    return this._bufferClaimedAt
      ? new Date(this._bufferClaimedAt.getTime())
      : null;
  }

  set bufferClaimedAt(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('bufferClaimedAt must be a valid Date or null');
      }
      this._bufferClaimedAt = new Date(value.getTime());
    } else {
      this._bufferClaimedAt = null;
    }
  }

  get nextSlotPosition(): number {
    return this._nextSlotPosition;
  }

  set nextSlotPosition(value: number) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('nextSlotPosition must be an integer >= 1');
    }
    this._nextSlotPosition = value;
  }

  get loopOrder(): readonly number[] | null {
    return this._loopOrder ? Object.freeze([...this._loopOrder]) : null;
  }

  set loopOrder(value: readonly number[] | null) {
    if (value === null || value === undefined) {
      this._loopOrder = null;
      return;
    }
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.some((position) => !Number.isInteger(position) || position < 1)
    ) {
      throw new Error(
        'loopOrder must be a non-empty array of positive integers',
      );
    }
    if (new Set(value).size !== value.length) {
      throw new Error('loopOrder must contain distinct slot positions');
    }
    const copy: number[] = [];
    for (const position of value as readonly number[]) {
      copy.push(position);
    }
    this._loopOrder = copy;
  }

  get storyClaimId(): string | null {
    return this._storyClaimId;
  }

  set storyClaimId(value: string | null) {
    if (value === null || value === undefined) {
      this._storyClaimId = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('storyClaimId must be a non-empty string or null');
    }
    this._storyClaimId = trimmed;
  }

  get storyClaimedAt(): Date | null {
    return this._storyClaimedAt
      ? new Date(this._storyClaimedAt.getTime())
      : null;
  }

  set storyClaimedAt(value: Date | null) {
    this._storyClaimedAt = copyNullableDate(value, 'storyClaimedAt');
  }

  get storyRetryAt(): Date | null {
    return this._storyRetryAt ? new Date(this._storyRetryAt.getTime()) : null;
  }

  set storyRetryAt(value: Date | null) {
    this._storyRetryAt = copyNullableDate(value, 'storyRetryAt');
  }

  get reporterVoiceId(): string | null {
    return this._reporterVoiceId;
  }

  set reporterVoiceId(value: string | null) {
    if (value === null || value === undefined) {
      this._reporterVoiceId = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('reporterVoiceId must be a non-empty string or null');
    }
    this._reporterVoiceId = trimmed;
  }

  get subreddits(): Collection<SubredditRef> {
    return this._subreddits;
  }

  private set subreddits(value: Collection<SubredditRef>) {
    this._subreddits = value;
  }

  get completedPosts(): Collection<PostRef> {
    return this._completedPosts;
  }

  private set completedPosts(value: Collection<PostRef>) {
    this._completedPosts = value;
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  private set createdAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('createdAt must be a valid Date');
      }
      this._createdAt = new Date(value.getTime());
    }
  }
}
