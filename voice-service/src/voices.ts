import type { ScriptCast, Turn } from './types';

/**
 * Who sounds like what, and what the voice should not read out loud.
 *
 * This lives here rather than in the app because it is a property of the speech
 * engine: the app sends speaker names and lines, and casting them is this
 * service's job. These pools are placeholder msedge voices for the locked cast
 * until the Libra/OpenVoice wiring lands.
 */

/** Approved derived caller voices; one is rotated per request. */
export const CALLER_VOICE_POOL = [
  'en-AU-NatashaNeural',
  'en-GB-MaisieNeural',
  'en-US-MichelleNeural',
] as const;

/** Approved reporter voices; a channel persists the one it was assigned. */
export const REPORTER_VOICE_POOL = [
  'en-GB-LibbyNeural',
  'en-US-EricNeural',
  'en-US-RogerNeural',
] as const;

export const SPEAKER_VOICE_MAP: Record<string, string> = {
  Nina: 'en-US-JennyNeural',
  Sam: 'en-US-GuyNeural',
  Bob: 'en-US-ChristopherNeural',
  Caller: CALLER_VOICE_POOL[0],
  Reporter: REPORTER_VOICE_POOL[0],
  // The station itself. A break announcement is not one of the hosts speaking,
  // so it needs a voice that has never been in the conversation - otherwise the
  // liner sounds like a host saying goodbye to themselves.
  Station: 'en-GB-SoniaNeural',
};

export const DEFAULT_VOICE = 'en-US-GuyNeural';

export const voiceForSpeaker = (speaker: string): string =>
  SPEAKER_VOICE_MAP[speaker] || DEFAULT_VOICE;

/** The cast one request will use and the identities to return to the app. */
export interface VoiceCasting {
  voiceFor: (speaker: string) => string;
  reporterVoiceId?: string;
  callerVoiceIds: string[];
}

/**
 * Per-channel casting state: honors a supplied reporter voice, assigns one from
 * the approved pool on first use, and rotates callers across requests. One
 * caster is reused for the life of the service so rotation is deterministic.
 */
export class VoiceCaster {
  private nextCallerIndex: number;

  constructor(startCallerIndex = 0) {
    const size = CALLER_VOICE_POOL.length;
    this.nextCallerIndex = ((startCallerIndex % size) + size) % size;
  }

  cast(turns: Turn[], cast: ScriptCast = {}): VoiceCasting {
    const speakers = new Set(turns.map((turn) => turn.speaker));

    let reporterVoiceId: string | undefined;
    if (speakers.has('Reporter')) {
      const requested = cast.reporterVoiceId;
      reporterVoiceId =
        typeof requested === 'string' && requested.length > 0
          ? requested
          : REPORTER_VOICE_POOL[0];
    }

    let callerVoice: string | undefined;
    const callerVoiceIds: string[] = [];
    if (speakers.has('Caller')) {
      callerVoice = CALLER_VOICE_POOL[this.nextCallerIndex];
      this.nextCallerIndex =
        (this.nextCallerIndex + 1) % CALLER_VOICE_POOL.length;
      callerVoiceIds.push(callerVoice);
    }

    const overrides: Record<string, string> = {};
    if (reporterVoiceId) overrides.Reporter = reporterVoiceId;
    if (callerVoice) overrides.Caller = callerVoice;

    return {
      voiceFor: (speaker) => overrides[speaker] ?? voiceForSpeaker(speaker),
      ...(reporterVoiceId ? { reporterVoiceId } : {}),
      callerVoiceIds,
    };
  }
}

export const createVoiceCaster = (startCallerIndex = 0): VoiceCaster =>
  new VoiceCaster(startCallerIndex);

/** Stage directions are for a reader, not a listener. */
export const cleanSpokenText = (text: string): string =>
  text
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
