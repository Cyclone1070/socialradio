import {
  PARKED_REASONS,
  QUALITY_VERDICTS,
  STORY_GATE_REASON_CODES,
  STORY_KINDS,
  STORY_STATUSES,
  type ParkedReason,
  type QualityVerdict,
  type StoryGateReasonCode,
  type StoryKind,
  type StoryStatus,
} from '../types/story.types';

function copyRequiredDate(value: Date, name: string): Date {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date`);
  }
  return new Date(value.getTime());
}

function copyNullableDate(value: Date | null, name: string): Date | null {
  if (value === null || value === undefined) return null;
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error(`${name} must be a valid Date or null`);
  }
  return new Date(value.getTime());
}

function normalizeNullableText(value: string | null): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed || null;
}

function normalizeNullableId(
  value: string | null,
  name: string,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`${name} cannot be empty`);
  }
  return trimmed;
}

export class Story {
  private _id!: string;
  private _channelId!: string;
  private _kind!: StoryKind;
  private _status!: StoryStatus;
  private _title!: string;
  private _materialVersion = 1;
  private _gatedVersion = 0;
  private _gateAttempts = 0;
  private _qualityScore: number | null = null;
  private _qualityVerdict: QualityVerdict | null = null;
  private _qualityReason: string | null = null;
  private _qualityReasonCodes: StoryGateReasonCode[] | null = null;
  private _reporterSuitable = false;
  private _gatePromptVersion: string | null = null;
  private _gatedAt: Date | null = null;
  private _useByAt!: Date;
  private _parkedReason: ParkedReason | null = null;
  private _heldBySlotId: string | null = null;
  private _heldByClaimId: string | null = null;
  private _heldAt: Date | null = null;
  private _reporterPiece = false;
  private _airedSegmentId: string | null = null;
  private _airedAt: Date | null = null;
  private _cooldownUntil: Date | null = null;
  private _scriptRejectionCount = 0;
  private _createdAt!: Date;
  private _updatedAt!: Date;

  constructor(
    channelId?: string,
    kind?: StoryKind,
    status?: StoryStatus,
    title?: string,
    useByAt?: Date,
    id?: string,
    createdAt?: Date,
    updatedAt?: Date,
  ) {
    if (channelId !== undefined) this.channelId = channelId;
    if (kind !== undefined) this.kind = kind;
    if (status !== undefined) this.status = status;
    if (title !== undefined) this.title = title;
    if (useByAt !== undefined) this.useByAt = useByAt;
    if (id !== undefined) this._id = id;
    if (createdAt !== undefined) this.createdAt = createdAt;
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
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('Story channelId cannot be empty');
    }
    this._channelId = trimmed;
  }

  get kind(): StoryKind {
    return this._kind;
  }

  set kind(value: StoryKind) {
    if (!STORY_KINDS.includes(value)) {
      throw new Error('Invalid story kind');
    }
    this._kind = value;
  }

  get status(): StoryStatus {
    return this._status;
  }

  set status(value: StoryStatus) {
    if (!STORY_STATUSES.includes(value)) {
      throw new Error('Invalid story status');
    }
    this._status = value;
  }

  get title(): string {
    return this._title;
  }

  set title(value: string) {
    this._title = value?.trim() ?? '';
  }

  get materialVersion(): number {
    return this._materialVersion;
  }

  set materialVersion(value: number) {
    if (!Number.isInteger(value) || value < 1) {
      throw new Error('materialVersion must be an integer >= 1');
    }
    this._materialVersion = value;
  }

  get gatedVersion(): number {
    return this._gatedVersion;
  }

  set gatedVersion(value: number) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('gatedVersion must be an integer >= 0');
    }
    this._gatedVersion = value;
  }

  get gateAttempts(): number {
    return this._gateAttempts;
  }

  set gateAttempts(value: number) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('gateAttempts must be an integer >= 0');
    }
    this._gateAttempts = value;
  }

  get qualityScore(): number | null {
    return this._qualityScore;
  }

  set qualityScore(value: number | null) {
    if (value === null || value === undefined) {
      this._qualityScore = null;
      return;
    }
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new Error(
        'qualityScore must be an integer between 0 and 100 or null',
      );
    }
    this._qualityScore = value;
  }

  get qualityVerdict(): QualityVerdict | null {
    return this._qualityVerdict;
  }

  set qualityVerdict(value: QualityVerdict | null) {
    if (value === null || value === undefined) {
      this._qualityVerdict = null;
      return;
    }
    if (!QUALITY_VERDICTS.includes(value)) {
      throw new Error('Invalid story quality verdict');
    }
    this._qualityVerdict = value;
  }

  get qualityReason(): string | null {
    return this._qualityReason;
  }

  set qualityReason(value: string | null) {
    this._qualityReason = normalizeNullableText(value);
  }

  get qualityReasonCodes(): readonly StoryGateReasonCode[] | null {
    return this._qualityReasonCodes
      ? Object.freeze([...this._qualityReasonCodes])
      : null;
  }

  set qualityReasonCodes(value: readonly StoryGateReasonCode[] | null) {
    if (value === null || value === undefined) {
      this._qualityReasonCodes = null;
      return;
    }
    const codes: readonly StoryGateReasonCode[] = value;
    for (const code of codes) {
      if (!(STORY_GATE_REASON_CODES as readonly string[]).includes(code)) {
        throw new Error(`Invalid story gate reason code: ${code}`);
      }
    }
    this._qualityReasonCodes = [...codes];
  }

  get reporterSuitable(): boolean {
    return this._reporterSuitable;
  }

  set reporterSuitable(value: boolean) {
    this._reporterSuitable = value;
  }

  get gatePromptVersion(): string | null {
    return this._gatePromptVersion;
  }

  set gatePromptVersion(value: string | null) {
    this._gatePromptVersion = normalizeNullableText(value);
  }

  get gatedAt(): Date | null {
    return this._gatedAt ? new Date(this._gatedAt.getTime()) : null;
  }

  set gatedAt(value: Date | null) {
    this._gatedAt = copyNullableDate(value, 'gatedAt');
  }

  get useByAt(): Date {
    return this._useByAt ? new Date(this._useByAt.getTime()) : this._useByAt;
  }

  set useByAt(value: Date) {
    this._useByAt = copyRequiredDate(value, 'useByAt');
  }

  get parkedReason(): ParkedReason | null {
    return this._parkedReason;
  }

  set parkedReason(value: ParkedReason | null) {
    if (value === null || value === undefined) {
      this._parkedReason = null;
      return;
    }
    if (!PARKED_REASONS.includes(value)) {
      throw new Error('Invalid parked reason');
    }
    this._parkedReason = value;
  }

  get heldBySlotId(): string | null {
    return this._heldBySlotId;
  }

  set heldBySlotId(value: string | null) {
    this._heldBySlotId = normalizeNullableId(value, 'Story heldBySlotId');
  }

  get heldByClaimId(): string | null {
    return this._heldByClaimId;
  }

  set heldByClaimId(value: string | null) {
    this._heldByClaimId = normalizeNullableId(value, 'Story heldByClaimId');
  }

  get heldAt(): Date | null {
    return this._heldAt ? new Date(this._heldAt.getTime()) : null;
  }

  set heldAt(value: Date | null) {
    this._heldAt = copyNullableDate(value, 'heldAt');
  }

  get reporterPiece(): boolean {
    return this._reporterPiece;
  }

  set reporterPiece(value: boolean) {
    this._reporterPiece = value;
  }

  get airedSegmentId(): string | null {
    return this._airedSegmentId;
  }

  set airedSegmentId(value: string | null) {
    this._airedSegmentId = normalizeNullableId(value, 'Story airedSegmentId');
  }

  get airedAt(): Date | null {
    return this._airedAt ? new Date(this._airedAt.getTime()) : null;
  }

  set airedAt(value: Date | null) {
    this._airedAt = copyNullableDate(value, 'airedAt');
  }

  get cooldownUntil(): Date | null {
    return this._cooldownUntil ? new Date(this._cooldownUntil.getTime()) : null;
  }

  set cooldownUntil(value: Date | null) {
    this._cooldownUntil = copyNullableDate(value, 'cooldownUntil');
  }

  get scriptRejectionCount(): number {
    return this._scriptRejectionCount;
  }

  set scriptRejectionCount(value: number) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('scriptRejectionCount must be an integer >= 0');
    }
    this._scriptRejectionCount = value;
  }

  get createdAt(): Date {
    return this._createdAt
      ? new Date(this._createdAt.getTime())
      : this._createdAt;
  }

  private set createdAt(value: Date) {
    this._createdAt = copyRequiredDate(value, 'createdAt');
  }

  get updatedAt(): Date {
    return this._updatedAt
      ? new Date(this._updatedAt.getTime())
      : this._updatedAt;
  }

  set updatedAt(value: Date) {
    this._updatedAt = copyRequiredDate(value, 'updatedAt');
  }
}
