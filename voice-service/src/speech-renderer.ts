import type { TurnDelivery } from './types';

/** The eight fixed speaker IDs exposed by Libra-TTS. */
export const BASE_VOICE_IDS = [
  'nina',
  'sofia',
  'aliya',
  'maya',
  'omar',
  'jon',
  'bob',
  'sam',
] as const;

export type BaseVoiceId = (typeof BASE_VOICE_IDS)[number];

/** An app-visible, catalogue-owned voice identity. Never a model speaker id. */
export type VoiceId = string;

/** One actor's resolved voice in a catalogue version (domain cast report). */
export interface VoiceCastAssignment {
  speaker: string;
  voiceId: VoiceId;
  rotating: boolean;
}

export interface VoiceCast {
  voiceCatalogVersion: string;
  assignments: readonly VoiceCastAssignment[];
}

/** The channel's committed predecessor for a rotating speaker. */
export interface VoiceRotationHint {
  speaker: string;
  afterVoiceId: VoiceId | null;
  afterVoiceCatalogVersion: string | null;
}

/** Stable FX chains implemented by the render worker (tts/renderer/audio.py). */
export const SPEECH_FX_CHAINS = ['telephone-band', 'guest-room'] as const;
export type SpeechFxChain = (typeof SPEECH_FX_CHAINS)[number];

export interface VoiceReference {
  id: string;
  sha256: string;
}

export type RenderVoice =
  | { kind: 'direct'; performer: BaseVoiceId }
  | {
      kind: 'derived';
      performer: BaseVoiceId;
      target: BaseVoiceId;
      reference: VoiceReference;
      fxChain: SpeechFxChain;
      tau: 0.3;
    };

export interface SpeechTurnPlan {
  turnId: string;
  text: string;
  language: 'en';
  delivery: TurnDelivery;
  seed: number;
  voice: RenderVoice;
}

export interface SpeechOutputFormat {
  encoding: 'wav';
  sampleRate: 24000;
  channels: 1;
  sampleFormat: 'pcm_s16le';
}

export const SPEECH_OUTPUT_FORMAT: SpeechOutputFormat = {
  encoding: 'wav',
  sampleRate: 24000,
  channels: 1,
  sampleFormat: 'pcm_s16le',
};

export interface SpeechRenderJob {
  protocolVersion: 1;
  jobId: string;
  voiceCatalogVersion: string;
  turns: readonly SpeechTurnPlan[];
  output: SpeechOutputFormat;
  /** Absolute Unix-ms deadline for this render attempt, when the caller set one. */
  deadlineAtEpochMs?: number;
}

export interface RenderedClip {
  turnId: string;
  audio: Uint8Array;
  sampleRate: 24000;
  channels: 1;
}

export interface SpeechRenderResult {
  jobId: string;
  rendererId: string;
  clips: readonly RenderedClip[];
}

/**
 * Outbound port owned by voice-service. It knows nothing about apps, channels,
 * stories or the voice catalogue. An adapter turns a fully resolved job into
 * canonical per-turn WAV clips.
 */
export interface SpeechRenderer {
  readonly id: string;
  render(job: SpeechRenderJob): Promise<SpeechRenderResult>;
}

/**
 * A failure from a speech renderer. Transient transport/provider failures are
 * retryable with the same immutable job; invalid jobs and invalid results are
 * not.
 */
export class SpeechRenderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** Server-provided delay before a retryable response (e.g. Retry-After). */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'SpeechRenderError';
  }
}

/** Selects one renderer by its configured id. There is no automatic fallback. */
export class SpeechRendererRegistry {
  private readonly byId = new Map<string, SpeechRenderer>();

  constructor(renderers: readonly SpeechRenderer[]) {
    for (const renderer of renderers) {
      const id = renderer.id.trim().toLowerCase();
      if (!id) throw new Error('Speech renderer id must not be empty');
      if (this.byId.has(id)) {
        throw new Error(`Duplicate speech renderer id "${id}"`);
      }
      this.byId.set(id, renderer);
    }
  }

  get(rendererId: string): SpeechRenderer {
    const id = rendererId.trim().toLowerCase();
    const renderer = this.byId.get(id);
    if (!renderer) {
      throw new Error(
        `Unknown speech renderer "${rendererId}" (registered: ${this.ids().join(', ') || 'none'})`,
      );
    }
    return renderer;
  }

  ids(): readonly string[] {
    return [...this.byId.keys()];
  }
}
