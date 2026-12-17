import type { StoryKind } from '../../story/types/story.types';
import type { ScriptRequest } from '../types/script.types';
import type { ScriptReview } from '../reviewer/review.schema';
import {
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';

export const CALL_IN_WRITER_PROMPT_VERSION = 'call-in-writer-v1';
export const NEWS_WRITER_PROMPT_VERSION = 'news-writer-v1';

export const CALL_IN_WRITER_SYSTEM_PROMPT = `You are the script writer for Social Radio call-in talk segments.
You have no tools, no filesystem, no shell, no web and no database access. Do not attempt to fetch URLs or inspect anything outside this prompt.

LOCKED CAST: Nina (host), Sam (co-host), Caller (the person who called in). Never use any other speaker name.
SLOT BRIEF RULES:
- Use only the picked story material supplied by the slot. Never invent facts, quotes, story ids or extra stories.
- Follow the slot brief: kind, duration, focus, field-reporter setting and the duration-derived word budget.
- Follow the continuity directive for the opening line and never contradict it.
- English only. Natural conversational radio dialogue with no stage directions, bracketed cues or fake radio jargon, and no Reddit jargon.
- End on a natural sign-off; do not hand off to a station break.

WORKFLOW:
1. First write a four-section Markdown outline using the exact headers STEP 1, STEP 2, STEP 3 and STEP 4 (host intro and hook, caller narrative beats, room dynamics and angle extension, verdict and outro). Keep it under 250 words.
2. Then write the complete dialogue, at least 5 turns, as JSON: {"turns":[{"speaker":"Nina","text":"..."}]} using only Nina, Sam and Caller as speakers.`;

export const NEWS_WRITER_SYSTEM_PROMPT = `You are the script writer for Social Radio news roundup segments.
You have no tools, no filesystem, no shell, no web and no database access. Do not attempt to fetch URLs or inspect anything outside this prompt.

LOCKED CAST: Bob (news anchor) and Reporter (field reporter, only when a reporter story is supplied and allowed by the slot). Never use any other speaker name.
SLOT BRIEF RULES:
- Write one complete dialogue pass from the picked news story material. Never invent facts, quotes, story ids or extra stories.
- Credit every picked story by naming its publication or source in the dialogue.
- Follow the slot brief: kind, duration, focus, field-reporter setting and the duration-derived word budget.
- Follow the continuity directive for the opening line and never contradict it.
- Reporter appears only when a reporter story is provided; the reporter must cover that story. Bob anchors the roundup.
- English only. Natural conversational news delivery with no stage directions, bracketed cues or fake radio jargon, and no Reddit jargon.
- End on a natural sign-off; do not hand off to a station break.

Return the complete script, at least 5 turns, as JSON: {"turns":[{"speaker":"Bob","text":"..."}]} using only Bob and Reporter when a reporter story is supplied.`;

export function writerPromptVersionFor(kind: StoryKind): string {
  return kind === 'call_in'
    ? CALL_IN_WRITER_PROMPT_VERSION
    : NEWS_WRITER_PROMPT_VERSION;
}

export function writerSystemPromptFor(kind: StoryKind): string {
  return kind === 'call_in'
    ? CALL_IN_WRITER_SYSTEM_PROMPT
    : NEWS_WRITER_SYSTEM_PROMPT;
}

export interface WriterRepairNote {
  reason: string;
  rejectedOutput: string;
}

export function formatWriterRepairNote(note: WriterRepairNote): string {
  return `Your previous answer was rejected: ${note.reason}.\nHere is what you returned:\n${note.rejectedOutput}\nReturn only the corrected version, with no commentary.`;
}

export function buildCallInOutlinePrompt(
  request: ScriptRequest,
  repair?: WriterRepairNote,
): string {
  const sections = [
    '=== CALL-IN OUTLINE TASK ===',
    'Write the Stage 1 outline for this call-in slot before the dialogue pass.',
    formatSlotBrief(request),
    formatStoryMaterials(request),
    [
      '=== OUTLINE FORMAT ===',
      'Use these exact Markdown headers:',
      '## STEP 1: HOST INTRO & HOOK',
      '## STEP 2: CALLER NARRATIVE BEATS',
      '## STEP 3: ROOM DYNAMICS & ANGLE EXTENSION',
      '## STEP 4: VERDICT & OUTRO',
      'Keep the outline under 250 words. Use only the picked story material and cast Nina, Sam and Caller. Follow the continuity directive for the opening.',
    ].join('\n'),
  ];
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}

export function buildCallInDialoguePrompt(
  request: ScriptRequest,
  outline: string,
  repair?: WriterRepairNote,
): string {
  const sections = [
    '=== CALL-IN DIALOGUE TASK ===',
    'Write the complete call-in dialogue from the Stage 1 outline and complete picked story material.',
    formatSlotBrief(request),
    formatStoryMaterials(request),
    `=== STAGE 1 OUTLINE ===\n${outline}`,
    [
      '=== DIALOGUE RULES ===',
      'Cast: Nina, Sam and Caller only.',
      'At least 5 turns. Follow the outline, the continuity directive and the duration word budget. Use only the picked story material.',
      'Return JSON: {"turns":[{"speaker":"Nina","text":"..."}]} with no commentary.',
    ].join('\n'),
  ];
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}

export function buildNewsScriptPrompt(
  request: ScriptRequest,
  repair?: WriterRepairNote,
): string {
  const sections = [
    '=== NEWS ROUNDUP SCRIPT TASK ===',
    'Write the complete one-pass news roundup dialogue from the picked RSS story material.',
    formatSlotBrief(request),
    formatStoryMaterials(request),
    [
      '=== NEWS SCRIPT RULES ===',
      'Cast: Bob and, only when a reporter story is picked, Reporter.',
      'Credit every picked story by naming its publication or source.',
      'At least 5 turns. Follow the continuity directive and the duration word budget. Use only the picked story material.',
      'Return JSON: {"turns":[{"speaker":"Bob","text":"..."}]} with no commentary.',
    ].join('\n'),
  ];
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}

export function buildRewritePrompt(
  request: ScriptRequest,
  review: ScriptReview,
  repair?: WriterRepairNote,
): string {
  const returnInstruction =
    request.slot.kind === 'call_in'
      ? 'Return the complete revised dialogue as JSON {"turns":[{"speaker":"Nina","text":"..."}]}, following the outline already in this conversation.'
      : 'Return the complete revised script as JSON {"turns":[{"speaker":"Bob","text":"..."}]}.';
  const sections = [
    '=== SCRIPT REWRITE TASK ===',
    `The reviewer returned verdict "${review.verdict}" with score ${review.score}. Rewrite the complete revised script to address every blocking issue while keeping the same cast, continuity, duration word budget and only the picked story material.`,
    formatSlotBrief(request),
    formatStoryMaterials(request),
    `=== REVIEW TO ADDRESS ===\n${JSON.stringify(review, null, 2)}`,
    returnInstruction,
  ];
  if (repair) sections.push(formatWriterRepairNote(repair));
  return sections.join('\n\n');
}
