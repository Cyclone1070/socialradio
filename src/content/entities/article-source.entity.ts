export class ArticleSource {
  private _id!: string;
  private _articleId!: string;
  private _rssFeedId!: string;
  private _guid!: string;
  private _originalUrl!: string;
  private _fetchedAt!: Date;

  constructor(
    articleId?: string,
    rssFeedId?: string,
    guid?: string,
    originalUrl?: string,
    fetchedAt?: Date,
    id?: string,
  ) {
    if (articleId !== undefined) this.articleId = articleId;
    if (rssFeedId !== undefined) this.rssFeedId = rssFeedId;
    if (guid !== undefined) this.guid = guid;
    if (originalUrl !== undefined) this.originalUrl = originalUrl;
    if (fetchedAt !== undefined) this.fetchedAt = fetchedAt;
    if (id !== undefined) this._id = id;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get articleId(): string {
    return this._articleId;
  }

  set articleId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('ArticleSource articleId cannot be empty');
    }
    this._articleId = trimmed;
  }

  get rssFeedId(): string {
    return this._rssFeedId;
  }

  set rssFeedId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('ArticleSource rssFeedId cannot be empty');
    }
    this._rssFeedId = trimmed;
  }

  get guid(): string {
    return this._guid;
  }

  set guid(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('ArticleSource guid cannot be empty');
    }
    this._guid = trimmed;
  }

  get originalUrl(): string {
    return this._originalUrl;
  }

  set originalUrl(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('ArticleSource originalUrl cannot be empty');
    }
    this._originalUrl = trimmed;
  }

  get fetchedAt(): Date {
    return this._fetchedAt
      ? new Date(this._fetchedAt.getTime())
      : this._fetchedAt;
  }

  set fetchedAt(value: Date) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new Error('fetchedAt must be a valid Date');
    }
    this._fetchedAt = new Date(value.getTime());
  }
}
