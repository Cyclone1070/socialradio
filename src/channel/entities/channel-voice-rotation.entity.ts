/**
 * Per-channel cursor for a rotating script speaker (today only "Caller").
 *
 * This is domain state, not rendering state: a channel is the listener's
 * sequence, so one show must not consume another show's rotation. The row is
 * written only inside the transaction that appends talk segments.
 */
export class ChannelVoiceRotation {
  private _id!: string;
  private _channelId!: string;
  private _speaker!: string;
  private _lastVoiceId!: string;
  private _voiceCatalogVersion!: string;
  private _updatedAt!: Date;

  constructor(
    channelId?: string,
    speaker?: string,
    lastVoiceId?: string,
    voiceCatalogVersion?: string,
    id?: string,
    updatedAt?: Date,
  ) {
    if (channelId !== undefined) this.channelId = channelId;
    if (speaker !== undefined) this.speaker = speaker;
    if (lastVoiceId !== undefined) this.lastVoiceId = lastVoiceId;
    if (voiceCatalogVersion !== undefined) {
      this.voiceCatalogVersion = voiceCatalogVersion;
    }
    if (id !== undefined) this._id = id;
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
    this._channelId = nonEmpty(value, 'ChannelVoiceRotation channelId');
  }

  get speaker(): string {
    return this._speaker;
  }

  set speaker(value: string) {
    this._speaker = nonEmpty(value, 'ChannelVoiceRotation speaker');
  }

  get lastVoiceId(): string {
    return this._lastVoiceId;
  }

  set lastVoiceId(value: string) {
    this._lastVoiceId = nonEmpty(value, 'ChannelVoiceRotation lastVoiceId');
  }

  get voiceCatalogVersion(): string {
    return this._voiceCatalogVersion;
  }

  set voiceCatalogVersion(value: string) {
    this._voiceCatalogVersion = nonEmpty(
      value,
      'ChannelVoiceRotation voiceCatalogVersion',
    );
  }

  get updatedAt(): Date {
    return this._updatedAt
      ? new Date(this._updatedAt.getTime())
      : this._updatedAt;
  }

  set updatedAt(value: Date) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new Error('ChannelVoiceRotation updatedAt must be a valid Date');
    }
    this._updatedAt = new Date(value.getTime());
  }
}

function nonEmpty(value: string, name: string): string {
  const trimmed = value?.trim();
  if (!trimmed) throw new Error(`${name} cannot be empty`);
  return trimmed;
}
