function copyNullableDate(value: Date | null, name: string): Date | null {
  if (value === null) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date or null`);
  }
  return new Date(value.getTime());
}

export class RssFeed {
  private _id!: string;
  private _name!: string;
  private _url!: string;
  private _lastFetchedAt: Date | null = null;
  private _fetchStartedAt: Date | null = null;
  private _fetchCooldownUntil: Date | null = null;
  private _fetchClaimId: string | null = null;
  private _etag: string | null = null;
  private _lastModified: string | null = null;
  private _createdAt!: Date;

  constructor(name?: string, url?: string, id?: string, createdAt?: Date) {
    if (name !== undefined) this.name = name;
    if (url !== undefined) this.url = url;
    if (id !== undefined) this._id = id;
    if (createdAt !== undefined) this.createdAt = createdAt;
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
      throw new Error('RssFeed name cannot be empty');
    }
    this._name = trimmed;
  }

  get url(): string {
    return this._url;
  }

  set url(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('RssFeed url cannot be empty');
    }
    this._url = trimmed;
  }

  get lastFetchedAt(): Date | null {
    return this._lastFetchedAt ? new Date(this._lastFetchedAt.getTime()) : null;
  }

  set lastFetchedAt(value: Date | null) {
    this._lastFetchedAt = copyNullableDate(value, 'lastFetchedAt');
  }

  get fetchStartedAt(): Date | null {
    return this._fetchStartedAt
      ? new Date(this._fetchStartedAt.getTime())
      : null;
  }

  set fetchStartedAt(value: Date | null) {
    this._fetchStartedAt = copyNullableDate(value, 'fetchStartedAt');
  }

  get fetchCooldownUntil(): Date | null {
    return this._fetchCooldownUntil
      ? new Date(this._fetchCooldownUntil.getTime())
      : null;
  }

  set fetchCooldownUntil(value: Date | null) {
    this._fetchCooldownUntil = copyNullableDate(value, 'fetchCooldownUntil');
  }

  get fetchClaimId(): string | null {
    return this._fetchClaimId;
  }

  set fetchClaimId(value: string | null) {
    if (value === null) {
      this._fetchClaimId = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('fetchClaimId must be a non-empty string or null');
    }
    this._fetchClaimId = trimmed;
  }

  get etag(): string | null {
    return this._etag;
  }

  set etag(value: string | null) {
    this._etag = value === null ? null : value.trim() || null;
  }

  get lastModified(): string | null {
    return this._lastModified;
  }

  set lastModified(value: string | null) {
    this._lastModified = value === null ? null : value.trim() || null;
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  private set createdAt(value: Date) {
    if (value !== undefined) {
      if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
        throw new Error('createdAt must be a valid Date');
      }
      this._createdAt = new Date(value.getTime());
    }
  }
}
