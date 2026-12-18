import {
  POST_MEDIA_FETCH_STATUSES,
  POST_MEDIA_KINDS,
  type PostMediaFetchStatus,
  type PostMediaKind,
} from '../types/post-media.types';
import { isValidPerceptualHash } from '../perceptual-hash';
import { OCR_MAX_TEXT_CHARS } from '../ocr';
import { isValidLocalFeatures } from '../local-features';

export class PostMedia {
  private _id!: string;
  private _postId!: string;
  private _position!: number;
  private _mediaKind!: PostMediaKind;
  private _sourceUrl!: string;
  private _storedPath: string | null = null;
  private _sha256: string | null = null;
  private _perceptualHash: string | null = null;
  private _ocrText: string | null = null;
  private _ocrConfidence: number | null = null;
  private _localFeatures: string | null = null;
  private _width: number | null = null;
  private _height: number | null = null;
  private _fetchStatus: PostMediaFetchStatus = 'stored';

  constructor(
    postId?: string,
    position?: number,
    mediaKind?: PostMediaKind,
    sourceUrl?: string,
    storedPath?: string | null,
    sha256?: string | null,
    width?: number | null,
    height?: number | null,
    fetchStatus?: PostMediaFetchStatus,
    id?: string,
  ) {
    if (postId !== undefined) this.postId = postId;
    if (position !== undefined) this.position = position;
    if (mediaKind !== undefined) this.mediaKind = mediaKind;
    if (sourceUrl !== undefined) this.sourceUrl = sourceUrl;
    if (storedPath !== undefined) this.storedPath = storedPath;
    if (sha256 !== undefined) this.sha256 = sha256;
    if (width !== undefined) this.width = width;
    if (height !== undefined) this.height = height;
    if (fetchStatus !== undefined) this.fetchStatus = fetchStatus;
    if (id !== undefined) this._id = id;
  }

  get id(): string {
    return this._id;
  }

  private set id(value: string) {
    this._id = value;
  }

  get postId(): string {
    return this._postId;
  }

  set postId(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('PostMedia postId cannot be empty');
    }
    this._postId = trimmed;
  }

  get position(): number {
    return this._position;
  }

  set position(value: number) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error('PostMedia position must be an integer >= 0');
    }
    this._position = value;
  }

  get mediaKind(): PostMediaKind {
    return this._mediaKind;
  }

  set mediaKind(value: PostMediaKind) {
    if (!POST_MEDIA_KINDS.includes(value)) {
      throw new Error('Invalid post media kind');
    }
    this._mediaKind = value;
  }

  get sourceUrl(): string {
    return this._sourceUrl;
  }

  set sourceUrl(value: string) {
    const trimmed = value?.trim();
    if (!trimmed) {
      throw new Error('PostMedia sourceUrl cannot be empty');
    }
    this._sourceUrl = trimmed;
  }

  get storedPath(): string | null {
    return this._storedPath;
  }

  set storedPath(value: string | null) {
    if (value === null || value === undefined) {
      this._storedPath = null;
      return;
    }
    const trimmed = value.trim();
    this._storedPath = trimmed || null;
  }

  get sha256(): string | null {
    return this._sha256;
  }

  set sha256(value: string | null) {
    if (value === null || value === undefined) {
      this._sha256 = null;
      return;
    }
    const trimmed = value.trim();
    this._sha256 = trimmed || null;
  }

  get perceptualHash(): string | null {
    return this._perceptualHash;
  }

  set perceptualHash(value: string | null) {
    if (value === null || value === undefined) {
      this._perceptualHash = null;
      return;
    }
    const normalized = value.trim().toLowerCase();
    if (!normalized) {
      this._perceptualHash = null;
      return;
    }
    if (!isValidPerceptualHash(normalized)) {
      throw new Error('PostMedia perceptualHash is invalid');
    }
    this._perceptualHash = normalized;
  }

  get ocrText(): string | null {
    return this._ocrText;
  }

  set ocrText(value: string | null) {
    if (value === null || value === undefined) {
      this._ocrText = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      this._ocrText = null;
      return;
    }
    if (trimmed.length > OCR_MAX_TEXT_CHARS) {
      throw new Error(
        `PostMedia ocrText must be at most ${OCR_MAX_TEXT_CHARS} characters`,
      );
    }
    this._ocrText = trimmed;
  }

  get ocrConfidence(): number | null {
    return this._ocrConfidence;
  }

  set ocrConfidence(value: number | null) {
    if (value === null || value === undefined) {
      this._ocrConfidence = null;
      return;
    }
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error('PostMedia ocrConfidence must be between 0 and 1');
    }
    this._ocrConfidence = value;
  }

  get localFeatures(): string | null {
    return this._localFeatures;
  }

  set localFeatures(value: string | null) {
    if (value === null || value === undefined) {
      this._localFeatures = null;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      this._localFeatures = null;
      return;
    }
    if (!isValidLocalFeatures(trimmed)) {
      throw new Error('PostMedia localFeatures is invalid');
    }
    this._localFeatures = trimmed;
  }

  get width(): number | null {
    return this._width;
  }

  set width(value: number | null) {
    if (value === null || value === undefined) {
      this._width = null;
      return;
    }
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error('PostMedia width must be a positive integer or null');
    }
    this._width = value;
  }

  get height(): number | null {
    return this._height;
  }

  set height(value: number | null) {
    if (value === null || value === undefined) {
      this._height = null;
      return;
    }
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error('PostMedia height must be a positive integer or null');
    }
    this._height = value;
  }

  get fetchStatus(): PostMediaFetchStatus {
    return this._fetchStatus;
  }

  set fetchStatus(value: PostMediaFetchStatus) {
    if (!POST_MEDIA_FETCH_STATUSES.includes(value)) {
      throw new Error('Invalid post media fetch status');
    }
    this._fetchStatus = value;
  }
}
