export class ScrapeJobRecord {
  private _id!: string;
  private _dedupeKey!: string;
  private _subreddit!: string;
  private _state: 'queued' | 'running' | 'done' | 'failed' = 'queued';
  private _attempts: number = 0;
  private _requestedAt!: Date;
  private _runAt!: Date;
  private _leasedUntil: Date | null = null;
  private _leaseOwner: string | null = null;
  private _startedAt: Date | null = null;
  private _finishedAt: Date | null = null;
  private _lastError: string | null = null;
  private _createdAt!: Date;

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get dedupeKey(): string {
    return this._dedupeKey;
  }

  set dedupeKey(value: string) {
    this._dedupeKey = value;
  }

  get subreddit(): string {
    return this._subreddit;
  }

  set subreddit(value: string) {
    this._subreddit = value;
  }

  get state(): 'queued' | 'running' | 'done' | 'failed' {
    return this._state;
  }

  set state(value: 'queued' | 'running' | 'done' | 'failed') {
    this._state = value;
  }

  get attempts(): number {
    return this._attempts;
  }

  set attempts(value: number) {
    this._attempts = value;
  }

  get requestedAt(): Date {
    return this._requestedAt
      ? new Date(this._requestedAt.getTime())
      : this._requestedAt;
  }

  private set requestedAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('requestedAt must be a valid Date');
      }
      this._requestedAt = new Date(value.getTime());
    }
  }

  get runAt(): Date {
    return this._runAt ? new Date(this._runAt.getTime()) : this._runAt;
  }

  private set runAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('runAt must be a valid Date');
      }
      this._runAt = new Date(value.getTime());
    }
  }

  get leasedUntil(): Date | null {
    return this._leasedUntil ? new Date(this._leasedUntil.getTime()) : null;
  }

  set leasedUntil(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('leasedUntil must be a valid Date or null');
      }
      this._leasedUntil = new Date(value.getTime());
    } else {
      this._leasedUntil = null;
    }
  }

  get leaseOwner(): string | null {
    return this._leaseOwner;
  }

  set leaseOwner(value: string | null) {
    this._leaseOwner = value;
  }

  get startedAt(): Date | null {
    return this._startedAt ? new Date(this._startedAt.getTime()) : null;
  }

  set startedAt(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('startedAt must be a valid Date or null');
      }
      this._startedAt = new Date(value.getTime());
    } else {
      this._startedAt = null;
    }
  }

  get finishedAt(): Date | null {
    return this._finishedAt ? new Date(this._finishedAt.getTime()) : null;
  }

  set finishedAt(value: Date | null) {
    if (value !== null) {
      if (!(value instanceof Date) || isNaN(value.getTime())) {
        throw new Error('finishedAt must be a valid Date or null');
      }
      this._finishedAt = new Date(value.getTime());
    } else {
      this._finishedAt = null;
    }
  }

  get lastError(): string | null {
    return this._lastError;
  }

  set lastError(value: string | null) {
    this._lastError = value;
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
