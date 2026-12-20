import type { Script } from '../../script/types/script.types';

/**
 * The app-to-voice HTTP body: the accepted script exactly as the script slice
 * produced it, so every turn carries its required delivery. Voice, language
 * and seed belong to the voice service and are never fields here.
 */
export type VoiceSynthesisRequest = Script;

/** What this slice hands back: the stored audio, its measured length and what fed it. */
export interface TalkData {
  filePath: string;
  durationSeconds: number;
  /** The stories this script was written from. */
  storyIds: string[];
  /** The caller voices the voice service rotated to for this request. */
  callerVoiceIds?: string[];
}
