/** What the app sends: one slot's script, speaker by speaker. */
export type ScriptKind = 'call_in' | 'news_roundup';

/**
 * The writer's delivery vocabulary. This is the voice-service's own wire
 * mirror: the two npm packages cannot import each other's source, so the
 * contract test compares these lists with the app's TURN_STYLES/TURN_PACES.
 */
export const TURN_STYLES = [
  'warm',
  'cheerful',
  'excited',
  'sad',
  'frightened',
  'calm',
  'serious',
  'wry',
  'tender',
  'whispering',
  'dramatic',
  'documentary',
] as const;
export type TurnStyle = (typeof TURN_STYLES)[number];

export const TURN_PACES = ['slow', 'fast'] as const;
export type TurnPace = (typeof TURN_PACES)[number];

/** Official Libra inline vocal tags, mirrored from the app's script schema. */
export const VOCAL_TAGS = [
  '<laugh>',
  '<chuckle>',
  '<giggle>',
  '<snicker>',
  '<sigh>',
  '<gasp>',
  '<breath>',
  '<heavy breath>',
  '<exhales>',
  '<phew>',
  '<short pause>',
  '<long pause>',
  '<cough>',
  '<throat-clearing>',
  '<sneeze>',
  '<yawn>',
  '<sob>',
  '<cry>',
  '<whimper>',
  '<groan>',
  '<tsk>',
  '<shout>',
] as const;
export type VocalTag = (typeof VOCAL_TAGS)[number];

export type TurnDelivery = { style: TurnStyle; pace?: TurnPace };
export type Turn = { speaker: string; text: string; delivery: TurnDelivery };

export type Script = {
  slotId: string;
  kind: ScriptKind;
  storyIds: string[];
  turns: Turn[];
  outline?: string | null;
};

/**
 * The complete request for one spoken turn. The voice, language and seed are
 * chosen by this service after casting and never appear on the wire from the
 * app. `text` still contains validated inline vocal tags; the placeholder
 * synthesizer removes them only after this request is built.
 */
export interface LibraSpeechRequest {
  text: string;
  voice: string;
  language: 'en';
  style: TurnStyle;
  pace?: TurnPace;
  seed: number;
}

/** What the service answers: the finished audio and how long it really is. */
export type Track = {
  audio: Buffer;
  seconds: number;
  callerVoiceIds?: string[];
};

/** The script had nothing a voice could say. Not an outage: the caller sent it. */
export class NothingToSpeakError extends Error {}
