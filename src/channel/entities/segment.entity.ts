import {
  decodeStoredScript,
  type StoredScript,
} from '../../script/script-document';
import { SLOT_KINDS, type SlotKind } from './slot.entity';

export abstract class Segment {
  private _id!: string;
  private _channelId!: string;
  private _playOrder!: number;
  private _audioUrl!: string;
  private _durationSeconds!: number;
  private _createdAt!: Date;
  private _slotId: string | null = null;
  private _slotKind: SlotKind | null = null;
  abstract readonly type: 'music' | 'talk' | 'jingle' | 'break_liner';

  constructor(createdAt?: Date, id?: string) {
    if (createdAt !== undefined) {
      this._createdAt = createdAt;
    }
    if (id !== undefined) {
      this._id = id;
    }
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
      throw new Error('channelId cannot be empty');
    }
    this._channelId = trimmed;
  }

  get playOrder(): number {
    return this._playOrder;
  }

  set playOrder(value: number) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('playOrder must be an integer >= 1');
    }
    this._playOrder = value;
  }

  get audioUrl(): string {
    return this._audioUrl;
  }

  set audioUrl(value: string) {
    this._audioUrl = value ?? '';
  }

  get durationSeconds(): number {
    return this._durationSeconds;
  }

  set durationSeconds(value: number) {
    if (
      typeof value !== 'number' ||
      isNaN(value) ||
      value <= 0 ||
      value > 7200
    ) {
      throw new Error('durationSeconds must be > 0 and <= 7200');
    }
    this._durationSeconds = value;
  }

  get slotId(): string | null {
    return this._slotId;
  }

  set slotId(value: string | null) {
    if (value === null || value === undefined) {
      this._slotId = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw new Error('slotId cannot be empty');
    }
    this._slotId = trimmed;
  }

  get slotKind(): SlotKind | null {
    return this._slotKind;
  }

  set slotKind(value: SlotKind | null) {
    if (value === null || value === undefined) {
      this._slotKind = null;
      return;
    }
    if (!SLOT_KINDS.includes(value)) {
      throw new Error('Invalid segment slotKind');
    }
    this._slotKind = value;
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

export class MusicSegment extends Segment {
  readonly type = 'music' as const;
  private _title!: string;
  private _artist!: string;

  constructor(title?: string, artist?: string, createdAt?: Date, id?: string) {
    super(createdAt, id);
    if (title !== undefined) {
      const trimmed = title?.trim();
      if (!trimmed) {
        throw new Error('title cannot be empty');
      }
      this._title = trimmed;
    }
    if (artist !== undefined) {
      const trimmed = artist?.trim();
      if (!trimmed) {
        throw new Error('artist cannot be empty');
      }
      this._artist = trimmed;
    }
  }

  get title(): string {
    return this._title;
  }

  private set title(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('title cannot be empty');
    }
    this._title = trimmed;
  }

  get artist(): string {
    return this._artist;
  }

  private set artist(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('artist cannot be empty');
    }
    this._artist = trimmed;
  }
}

export class TalkSegment extends Segment {
  readonly type = 'talk' as const;
  private _status: 'generating' | 'ready' | 'failed' = 'generating';
  private _script: StoredScript | null = null;

  constructor(
    slotId?: string | null,
    status?: 'generating' | 'ready' | 'failed',
    createdAt?: Date,
    id?: string,
    slotKind?: SlotKind | null,
  ) {
    super(createdAt, id);
    if (slotId !== undefined) {
      this.slotId = slotId;
    }
    if (status !== undefined) {
      this.status = status;
    }
    if (slotKind !== undefined) {
      this.slotKind = slotKind;
    }
  }

  get status(): 'generating' | 'ready' | 'failed' {
    return this._status;
  }

  set status(value: 'generating' | 'ready' | 'failed') {
    if (value !== 'generating' && value !== 'ready' && value !== 'failed') {
      throw new Error('Invalid segment status');
    }
    this._status = value;
  }

  get script(): StoredScript | null {
    return this._script ? decodeStoredScript(this._script) : null;
  }

  set script(value: StoredScript | null | undefined) {
    if (value === null || value === undefined) {
      this._script = null;
      return;
    }
    this._script = decodeStoredScript(value);
  }
}

export class JingleSegment extends Segment {
  readonly type = 'jingle' as const;
}

export class BreakLinerSegment extends Segment {
  readonly type = 'break_liner' as const;
}
