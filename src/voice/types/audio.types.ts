import type { Script } from '../../script/types/script.types';

/**
 * App-to-voice-service request envelope. The accepted script stays untouched;
 * channel context, the channel's committed rotation hint and the request
 * deadline live beside it, not inside the writer's script document.
 */
export interface VoiceRotationHint {
  speaker: string;
  afterVoiceId: string | null;
  afterVoiceCatalogVersion: string | null;
}

export interface VoiceSynthesisContext {
  channelId: string;
  rotationHints: VoiceRotationHint[];
  /** Absolute wall-clock deadline (Unix ms) for this synthesis request. */
  deadlineAtEpochMs: number;
}

export interface VoiceSynthesisRequest {
  script: Script;
  channelId: string;
  rotationHints: VoiceRotationHint[];
  deadlineAtEpochMs: number;
}

/** One speaker's resolved voice in the catalogue version used for this track. */
export interface VoiceCastAssignment {
  speaker: string;
  voiceId: string;
  /** True when this speaker comes from a rotating pool and may advance it. */
  rotating: boolean;
}

export interface VoiceCast {
  voiceCatalogVersion: string;
  assignments: VoiceCastAssignment[];
}

/** What this slice hands back: the stored audio, its measured length and what fed it. */
export interface TalkData {
  filePath: string;
  durationSeconds: number;
  /** The stories this script was written from. */
  storyIds: string[];
  /** The concrete voice used for every spoken script speaker. */
  voiceCast: VoiceCast;
}
