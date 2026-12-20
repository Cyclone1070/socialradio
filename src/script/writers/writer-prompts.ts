import type { StoryKind } from '../../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from '../reviewer/review.schema';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';
import { formatRevisionBrief, formatTurns } from '../script-prompt-render';

export const CALL_IN_WRITER_PROMPT_VERSION = 'call-in-writer-v2';
export const NEWS_WRITER_PROMPT_VERSION = 'news-writer-v2';

export const WRITER_SYSTEM_PROMPT =
  'You are the Social Radio script writer. Complete the requested writing task using the supplied slot brief and story material.';

export function writerPromptVersionFor(kind: StoryKind): string {
  return kind === 'call_in'
    ? CALL_IN_WRITER_PROMPT_VERSION
    : NEWS_WRITER_PROMPT_VERSION;
}

export interface WriterRepairNote {
  reason: string;
  rejectedOutput: string;
}

export function formatWriterRepairNote(note: WriterRepairNote): string {
  return `Your previous answer was rejected: ${note.reason}.
Here is what you returned:
${note.rejectedOutput}
Return only the corrected version, with no commentary.`;
}

function contextSections(request: ScriptRequest): string[] {
  return [
    formatSlotBrief(request),
    `=== ALLOWED SPEAKERS ===\n${formatAllowedSpeakers(request)}`,
    formatStoryMaterials(request),
  ];
}

/** Call-in only: the four-section outline; the outline JSON schema is sent by the runtime. */
export function buildOutlinePrompt(
  request: ScriptRequest,
  repair?: WriterRepairNote,
): string {
  const sections = [
    '=== CALL-IN OUTLINE TASK ===',
    'Write the four-section outline for this call-in slot.',
    ...contextSections(request),
    [
      'Use these exact Markdown headers:',
      '## STEP 1: HOST INTRO & HOOK',
      '## STEP 2: CALLER NARRATIVE BEATS',
      '## STEP 3: ROOM DYNAMICS & ANGLE EXTENSION',
      '## STEP 4: VERDICT & OUTRO',
    ].join('\n'),
  ];
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}

export interface ScriptPromptInput {
  request: ScriptRequest;
  outline?: string;
  currentDraft?: readonly ScriptTurn[];
  review?: ScriptReview;
  repair?: WriterRepairNote;
}

/**
 * Dialogue, news and rewrite all use this task shape and the same writer script
 * schema. A rewrite is the only mode with a current draft and revision brief.
 */
export function buildScriptPrompt(input: ScriptPromptInput): string {
  const { request, outline, currentDraft, review, repair } = input;
  const task =
    review !== undefined
      ? 'Rewrite the complete script from the current draft and the revision brief.'
      : request.slot.kind === 'call_in'
        ? 'Write the complete call-in dialogue from the outline and supplied story material.'
        : 'Write the complete news roundup script from the supplied story material.';
  const sections = [
    '=== SCRIPT WRITING TASK ===',
    task,
    ...contextSections(request),
  ];
  if (outline !== undefined) {
    sections.push(`=== OUTLINE ===\n${outline}`);
  }
  if (review !== undefined) {
    sections.push(formatRevisionBrief(review, request, currentDraft ?? []));
  } else if (currentDraft !== undefined) {
    sections.push(`=== CURRENT DRAFT ===\n${formatTurns(currentDraft)}`);
  }
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}
