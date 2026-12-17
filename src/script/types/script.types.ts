import type { StoryKind, StoryMaterial } from '../../story/types/story.types';

export interface ScriptTurn {
  speaker: string;
  text: string;
}

/** One slot's writer brief, with scalar fields so no channel type crosses. */
export interface ScriptSlotBrief {
  id: string;
  kind: StoryKind;
  durationSeconds: number;
  focus?: string;
  allowFieldReporter: boolean;
}

/**
 * Everything a writer and reviewer may see for one slot attempt. Only the
 * picked stories are present; unrelated stories never enter the request.
 */
export interface ScriptRequest {
  slot: ScriptSlotBrief;
  stories: StoryMaterial[];
  reporterStoryId?: string;
  continuityDirective?: string;
}

export interface ScriptData {
  slotId: string;
  kind: StoryKind;
  storyIds: string[];
  reporterStoryId?: string;
  turns: ScriptTurn[];
  outline?: string;
}

/**
 * A script that cannot be aired: either hard validation failed or the
 * reviewer loop ended without a satisfied review. Callers decide whether to
 * pool or hold stories; storyIds are the picked stories that carried it.
 */
export interface ScriptRejection {
  reason: string;
  slotId?: string;
  storyIds: string[];
  /** Present when the final review named one picked story as the cause. */
  storyId?: string;
}

export type ScriptOutcome =
  | { kind: 'ready'; script: ScriptData }
  | { kind: 'rejected'; rejection: ScriptRejection };
