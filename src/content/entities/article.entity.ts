function copyDate(value: Date, name: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date`);
  }
  return new Date(value.getTime());
}

export class Article {
  private _id!: string;
  private _canonicalUrl!: string;
  private _title!: string;
  private _summary!: string;
  private _content: string | null = null;
  private _publicationName!: string;
  private _author: string | null = null;
  private _publishedAt!: Date;
  private _firstSeenAt!: Date;

  constructor(
    canonicalUrl?: string,
    title?: string,
    summary?: string,
    content?: string | null,
    publicationName?: string,
    author?: string | null,
    publishedAt?: Date,
    firstSeenAt?: Date,
    id?: string,
  ) {
    if (canonicalUrl !== undefined) this.canonicalUrl = canonicalUrl;
    if (title !== undefined) this.title = title;
    if (summary !== undefined) this.summary = summary;
    if (content !== undefined) this.content = content;
    if (publicationName !== undefined) {
      this.publicationName = publicationName;
    }
    if (author !== undefined) this.author = author;
    if (publishedAt !== undefined) this.publishedAt = publishedAt;
    if (firstSeenAt !== undefined) this.firstSeenAt = firstSeenAt;
    if (id !== undefined) this._id = id;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get canonicalUrl(): string {
    return this._canonicalUrl;
  }

  set canonicalUrl(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('Article canonicalUrl cannot be empty');
    }
    this._canonicalUrl = trimmed;
  }

  get title(): string {
    return this._title;
  }

  set title(value: string) {
    this._title = value?.trim() ?? '';
  }

  get summary(): string {
    return this._summary;
  }

  set summary(value: string) {
    this._summary = value?.trim() ?? '';
  }

  get content(): string | null {
    return this._content;
  }

  set content(value: string | null) {
    if (value === null) {
      this._content = null;
      return;
    }
    const trimmed = value.trim();
    this._content = trimmed || null;
  }

  get publicationName(): string {
    return this._publicationName;
  }

  set publicationName(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('Article publicationName cannot be empty');
    }
    this._publicationName = trimmed;
  }

  get author(): string | null {
    return this._author;
  }

  set author(value: string | null) {
    if (value === null) {
      this._author = null;
      return;
    }
    this._author = value.trim() || null;
  }

  get publishedAt(): Date {
    return this._publishedAt
      ? new Date(this._publishedAt.getTime())
      : this._publishedAt;
  }

  set publishedAt(value: Date) {
    this._publishedAt = copyDate(value, 'publishedAt');
  }

  get firstSeenAt(): Date {
    return this._firstSeenAt
      ? new Date(this._firstSeenAt.getTime())
      : this._firstSeenAt;
  }

  private set firstSeenAt(value: Date) {
    this._firstSeenAt = copyDate(value, 'firstSeenAt');
  }
}
