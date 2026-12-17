/** What this slice hands back: the stored audio, its measured length and what fed it. */
export interface TalkData {
  filePath: string;
  durationSeconds: number;
  /** The stories this script was written from. */
  storyIds: string[];
  /**
   * The reporter voice used for this script, present when the voice service
   * reported one. The channel persists it so a returning reporter keeps the
   * same voice.
   */
  reporterVoiceId?: string;
  /** The caller voices the voice service rotated to for this request. */
  callerVoiceIds?: string[];
}
