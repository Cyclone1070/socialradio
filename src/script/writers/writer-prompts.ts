import type { StoryKind } from '../../story/types/story.types';
import type { ScriptRequest, ScriptTurn } from '../types/script.types';
import type { ScriptReview } from '../reviewer/review.schema';
import {
  formatAllowedSpeakers,
  formatSlotBrief,
  formatStoryMaterials,
} from '../script-prompt-material';
import { formatRevisionBrief, formatTurns } from '../script-prompt-render';
import { wordBudgetForDuration } from '../script-validator';

export const CALL_IN_OUTLINE_PROMPT_VERSION = 'call-in-outline-v3';
export const CALL_IN_WRITER_PROMPT_VERSION = 'call-in-writer-v3';
export const NEWS_WRITER_PROMPT_VERSION = 'news-writer-v4';

const SPOKEN_VOICE_STANDARD = `
The supplied story material is your starting point, not a fence. Deepen it. Follow an interesting comment, add context, a small scene, a line someone might really say, an opinion, a comparison. Add anything that makes the script richer and more entertaining — but never contradict the names, numbers, relationships, sequence or tone in the material, and never contradict a line you have already written. New material must feel like it came from the same person and the same world.

Write for a mouth and an ear:
- One thought at a time. Most lines should be one short sentence. Say numbers as a person would say them: one price at a time. Avoid semicolons and stacked clauses.
- One move per turn. Ask, answer, react, object, or change the subject. “Wait.” “What?” “She said what?” are real lines. Do not make every turn a paragraph. A longer story is fine when someone is actually telling it.
- Answer the previous line. The next speaker reacts to what was just said.
- Use mouth words. Contractions, phrasal verbs, concrete nouns, simple descriptions. A softener (“I think”, “maybe”, “sort of”) is fine when the speaker is unsure. Do not add “um”, “uh” or “you know” for flavour. Linking words (“so”, “but”, “well”, “anyway”) are useful when they start, turn or end a thought.
- Put the specific thing in. An object, a price, a sentence someone actually said, a small ordinary detail. Show feeling through what someone says and does. Do not label the emotion.
- Open in a moment, not a topic. A person doing something, a question, a surprising fact or a line just said.
- End on something earned: a decision, image or callback. No slogan, moral or recap.
- Vary the delivery style and pace with the emotional shift.
`;

export const CALL_IN_OUTLINE_SYSTEM_PROMPT = `You are the Social Radio call-in outline writer. Turn the supplied story into a plan for a live conversation, not four essay topics or a script in disguise.

${SPOKEN_VOICE_STANDARD}

An outline is a beat map. Each step should name the question the listener wants answered and one to three beats that move it forward: an action, a concrete detail, a reaction, a decision. Use the material and add what the story needs to feel full — a believable scene, a line someone might say, a small pay-off. If the story contains a change or reversal, show it. Keep the caller’s question visible until a real answer. Do not write finished dialogue here.`;

export const CALL_IN_WRITER_SYSTEM_PROMPT = `You are the Social Radio call-in dialogue writer. Write the complete spoken exchange between the hosts and the caller from the supplied outline and story material.

${SPOKEN_VOICE_STANDARD}

This is a live call-in. The caller has a real question at the centre; the hosts help the room discover it. Let the caller answer what was actually asked. Let one host react to what they just heard, not to an imagined topic. Keep the caller’s question and answer moving; do not have the hosts recite the story back. The two hosts should not sound alike. Do not invent a second anchor or a narrator.`;

const NEWS_VOICE_STANDARD = `
The supplied story material is your starting point, not a fence. Add the context, detail and plain explanation a listener needs. Keep names, numbers, dates and claims consistent with the material and with earlier lines.

Write a single-voice news roundup for Bob:
- Start with the news. The first sentence says what changed and why a listener should care. A short greeting and date is fine; a quick preview of the top stories is optional. Do not open with “Today we’re talking about…” and do not save the main fact for a twist.
- Put the most important facts first, then the detail a listener would ask for next. Later items can be shorter; stop when the useful facts are done.
- Name the source before the claim: “The Harbor Gazette reports…” “Police say…” “According to…” Do not leave a contested claim with no source.
- One idea per sentence. Most sentences should be 10–16 words; over roughly 25 is usually too long. Use active verbs, plain words, rounded numbers, and a title before a name. Avoid semicolons and parentheses.
- Move to a new story with a plain signpost (“Now to…”, “Also…”, “Overseas…”) or the next subject. No forced connection and no “and in other news.”
- Tell each item so it stands alone: who is involved, where and what happened before pronouns and abbreviations.
- End with a short sign-off (“That’s the roundup. I’m Bob.”), not a slogan, moral or recap.
- No dialogue, no interview question, no invented second host, and no invented soundbite. A “turn” is only where Bob pauses; the whole script is one continuous voice.
- Vary delivery with the content, but keep a steady news read.
`;

export const NEWS_WRITER_SYSTEM_PROMPT = `You are the Social Radio news roundup writer. Write the complete spoken news script from the supplied story material. Bob is the only speaker.

${NEWS_VOICE_STANDARD}

Lead with what changed, why it matters now, and who says so. Give the clearest details in order, connect items plainly, and stop when the useful facts are done.`;

export function writerSystemPromptFor(kind: StoryKind): string {
  return kind === 'call_in'
    ? CALL_IN_WRITER_SYSTEM_PROMPT
    : NEWS_WRITER_SYSTEM_PROMPT;
}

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
      '',
      'The four headings are fixed. Inside them, write a plan for a live conversation. Under each step, name the question the listener now wants answered and one to three beats that move it forward. A beat is an action, a concrete detail, a reaction or a decision. Use the details in the material, and add what the story needs to feel full: a believable scene, a line someone might say, a small pay-off. If the story contains a change or reversal, show it. Keep the caller’s question visible until a real answer. Do not write finished dialogue here.',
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
        : 'Write the complete news roundup script from the supplied story material. Bob is the only speaker. Lead with what changed and why it matters now. Name and credit the publication, then give the clearest details in order. Connect items with a natural change of thought, not “and in other news.” Expand a thin item with plausible context that fits the report. One voice only; do not invent a co-host. End on a clear fact, decision or picture from the reporting.';
  const sections = [
    '=== SCRIPT WRITING TASK ===',
    task,
    ...contextSections(request),
  ];
  const budget = wordBudgetForDuration(request.slot.durationSeconds);
  const checks =
    request.slot.kind === 'call_in'
      ? 'Before answering, check: from the first two turns, a reader gets who is involved and what the problem is; each sentence carries one new idea; in a call-in each turn answers the one before; no fact is repeated without purpose; the ending is earned. Use the outline as a spine, not as words to copy.'
      : 'Before answering, check: the first sentence says what changed and why it matters; the most important facts lead; every contested claim names its source before the claim; each sentence carries one idea; numbers are rounded to what a listener can hold; Bob is the only voice; every item stands alone; the ending is a short sign-off.';
  sections.push(
    `=== SPOKEN LENGTH AND CHECKS ===\nTarget ${budget.targetWords} spoken words for ${request.slot.durationSeconds} seconds (allowed ${budget.minWords}-${budget.maxWords}; scale by duration). Aim at the target, not the ceiling.\n\n${checks}\n\nYou may add details and context freely. Keep every new detail consistent with the supplied story and with the rest of the script.`,
  );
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
