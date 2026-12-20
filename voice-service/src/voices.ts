import { Turn, VOCAL_TAGS } from './types';

/**
 * Who sounds like what, and what the voice should not read out loud.
 *
 * This lives here rather than in the app because it is a property of the speech
 * engine: the app sends speaker names and lines, and casting them is this
 * service's job. The pools hold Libra base voice ids for the locked cast; the
 * placeholder engine translates them to msedge voice names until the locked
 * Libra/OpenVoice wiring lands.
 */

/** The eight Libra base voice ids from tts/base-voices/manifest.json. */
export const LIBRA_BASE_VOICE_IDS = [
  'nina',
  'sofia',
  'aliya',
  'maya',
  'omar',
  'jon',
  'bob',
  'sam',
] as const;

/** Caller targets from the non-host base voices; one is rotated per request. */
export const CALLER_VOICE_POOL = ['sofia', 'aliya', 'omar', 'jon'] as const;

export const SPEAKER_VOICE_MAP: Record<string, string> = {
  Nina: 'nina',
  Sam: 'sam',
  Bob: 'bob',
  Caller: CALLER_VOICE_POOL[0],
  // The station has no locked role voice yet. 'maya' is an unused base id, not
  // a host, so a break announcement still has a voice of its own.
  Station: 'maya',
};

export const DEFAULT_VOICE = 'sam';

/**
 * The placeholder msedge engine needs its own voice names; the app/voice layer
 * speaks in the normalized Libra base ids. This adapter is placeholder-only and
 * is not a production cast decision.
 */
export const MSEDGE_PLACEHOLDER_VOICES: Record<string, string> = {
  nina: 'en-US-JennyNeural',
  sam: 'en-US-GuyNeural',
  bob: 'en-US-ChristopherNeural',
  sofia: 'en-AU-NatashaNeural',
  aliya: 'en-GB-MaisieNeural',
  omar: 'en-US-MichelleNeural',
  jon: 'en-US-MichelleNeural',
  maya: 'en-GB-SoniaNeural',
};

export const msedgeVoiceFor = (voice: string): string =>
  MSEDGE_PLACEHOLDER_VOICES[voice] ?? voice;

export const voiceForSpeaker = (speaker: string): string =>
  SPEAKER_VOICE_MAP[speaker] || DEFAULT_VOICE;

/** The cast one request will use and the identities to return to the app. */
export interface VoiceCasting {
  voiceFor: (speaker: string) => string;
  callerVoiceIds: string[];
}

/**
 * Per-channel casting state: rotates callers across requests. One caster is
 * reused for the life of the service so rotation is deterministic.
 */
export class VoiceCaster {
  private nextCallerIndex: number;

  constructor(startCallerIndex = 0) {
    const size = CALLER_VOICE_POOL.length;
    this.nextCallerIndex = ((startCallerIndex % size) + size) % size;
  }

  cast(turns: Turn[]): VoiceCasting {
    const speakers = new Set(turns.map((turn) => turn.speaker));

    let callerVoice: string | undefined;
    const callerVoiceIds: string[] = [];
    if (speakers.has('Caller')) {
      callerVoice = CALLER_VOICE_POOL[this.nextCallerIndex];
      this.nextCallerIndex =
        (this.nextCallerIndex + 1) % CALLER_VOICE_POOL.length;
      callerVoiceIds.push(callerVoice);
    }

    const overrides: Record<string, string> = {};
    if (callerVoice) overrides.Caller = callerVoice;

    return {
      voiceFor: (speaker) => overrides[speaker] ?? voiceForSpeaker(speaker),
      callerVoiceIds,
    };
  }
}

export const createVoiceCaster = (startCallerIndex = 0): VoiceCaster =>
  new VoiceCaster(startCallerIndex);

const VOCAL_TAG_SET: ReadonlySet<string> = new Set(VOCAL_TAGS);
const ANGLE_RUN = /<[^<>\r\n]*>/g;

/**
 * The placeholder msedge voice cannot perform Libra vocal tags. Remove only the
 * official tag literals; an arbitrary angle-bracket run is not ours to eat.
 */
export const stripVocalTags = (text: string): string =>
  text.replace(ANGLE_RUN, (raw) => (VOCAL_TAG_SET.has(raw) ? '' : raw));

/** Stage directions and vocal tags are for a reader, not a listener. */
export const cleanSpokenText = (text: string): string =>
  stripVocalTags(text)
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
