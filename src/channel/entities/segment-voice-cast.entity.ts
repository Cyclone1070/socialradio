/** Immutable proof of which voice voiced a speaker in one talk segment. */
export class SegmentVoiceCast {
  private _id!: string;
  private _segmentId!: string;
  private _speaker!: string;
  private _voiceId!: string;
  private _voiceCatalogVersion!: string;
  private _createdAt!: Date;

  constructor(
    segmentId?: string,
    speaker?: string,
    voiceId?: string,
    voiceCatalogVersion?: string,
    id?: string,
    createdAt?: Date,
  ) {
    if (segmentId !== undefined) this.segmentId = segmentId;
    if (speaker !== undefined) this.speaker = speaker;
    if (voiceId !== undefined) this.voiceId = voiceId;
    if (voiceCatalogVersion !== undefined) {
      this.voiceCatalogVersion = voiceCatalogVersion;
    }
    if (id !== undefined) this._id = id;
    if (createdAt !== undefined) this.createdAt = createdAt;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get segmentId(): string {
    return this._segmentId;
  }

  set segmentId(value: string) {
    this._segmentId = nonEmpty(value, 'SegmentVoiceCast segmentId');
  }

  get speaker(): string {
    return this._speaker;
  }

  set speaker(value: string) {
    this._speaker = nonEmpty(value, 'SegmentVoiceCast speaker');
  }

  get voiceId(): string {
    return this._voiceId;
  }

  set voiceId(value: string) {
    this._voiceId = nonEmpty(value, 'SegmentVoiceCast voiceId');
  }

  get voiceCatalogVersion(): string {
    return this._voiceCatalogVersion;
  }

  set voiceCatalogVersion(value: string) {
    this._voiceCatalogVersion = nonEmpty(
      value,
      'SegmentVoiceCast voiceCatalogVersion',
    );
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  set createdAt(value: Date) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new Error('SegmentVoiceCast createdAt must be a valid Date');
    }
    this._createdAt = new Date(value.getTime());
  }
}

function nonEmpty(value: string, name: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`${name} cannot be empty`);
  return trimmed;
}
