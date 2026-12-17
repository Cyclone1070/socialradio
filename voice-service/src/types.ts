/** What the app sends: one slot's script, speaker by speaker. */
export type ScriptKind = 'call_in' | 'news_roundup';
export type Turn = { speaker: string; text: string };

/** The channel identities the app already holds when it asks for audio. */
export type ScriptCast = { reporterVoiceId?: string | null };

export type Script = {
  slotId: string;
  kind: ScriptKind;
  storyIds: string[];
  reporterStoryId?: string;
  turns: Turn[];
  outline?: string;
  cast?: ScriptCast;
};

/**
 * What the service answers: the finished audio, how long it really is, and the
 * cast it used so the channel can persist a newly assigned reporter voice.
 */
export type Track = {
  audio: Buffer;
  seconds: number;
  reporterVoiceId?: string;
  callerVoiceIds?: string[];
};

/** The script had nothing a voice could say. Not an outage: the caller sent it. */
export class NothingToSpeakError extends Error {}
