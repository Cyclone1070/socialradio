import type {
  Script,
  ScriptRequest,
  ScriptTurn,
  WriterScriptReply,
} from './types/script.types';
import {
  MIN_SCRIPT_TURNS,
  VOCAL_TAGS,
  scriptSchema,
} from './types/script.schema';
import { describeOpeningProblem, readContinuityDirective } from './opening';

export const CALL_IN_CAST = ['Nina', 'Sam', 'Caller'] as const;
export const NEWS_BASE_CAST = ['Bob'] as const;
export const NEWS_CAST = NEWS_BASE_CAST;
/** Every speaker any accepted script may contain. The script gate owns this. */
export const SCRIPT_SPEAKERS = [...CALL_IN_CAST, ...NEWS_CAST] as const;
export const SPOKEN_WORDS_PER_MINUTE = 150;
export const WORD_BUDGET_MIN_RATIO = 0.5;
export const WORD_BUDGET_MAX_RATIO = 1.5;

export interface WordBudget {
  targetWords: number;
  minWords: number;
  maxWords: number;
}

export function wordBudgetForDuration(durationSeconds: number): WordBudget {
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : 0;
  const targetWords = Math.max(
    1,
    Math.round((safeDuration / 60) * SPOKEN_WORDS_PER_MINUTE),
  );
  const minWords = Math.max(1, Math.floor(targetWords * WORD_BUDGET_MIN_RATIO));
  const maxWords = Math.max(
    minWords,
    Math.ceil(targetWords * WORD_BUDGET_MAX_RATIO),
  );
  return { targetWords, minWords, maxWords };
}

export function normalizeSpeakerForCast(
  speaker: string,
  allowed: readonly string[],
): string {
  const trimmed = speaker.trim();
  const canonical = allowed.find(
    (name) => name.toLowerCase() === trimmed.toLowerCase(),
  );
  return canonical ?? trimmed;
}

export function allowedSpeakersForRequest(request: ScriptRequest): string[] {
  if (request.slot.kind === 'call_in') return [...CALL_IN_CAST];
  return [...NEWS_CAST];
}

export function requiredSpeakersForRequest(request: ScriptRequest): string[] {
  if (request.slot.kind === 'call_in') return [...CALL_IN_CAST];
  return [...NEWS_CAST];
}

export function describeOutlineProblem(outlineText: string): string | null {
  if (!outlineText || outlineText.trim().length === 0) {
    return 'the answer came back empty';
  }
  const missing = ['STEP 1', 'STEP 2', 'STEP 3', 'STEP 4'].filter(
    (step) => !new RegExp(step, 'i').test(outlineText),
  );
  return missing.length > 0
    ? `it is missing the ${missing.join(', ')} header(s)`
    : null;
}

export function describeRequestProblems(request: ScriptRequest): string[] {
  const problems: string[] = [];
  if (request.stories.length === 0) {
    problems.push('no picked stories were supplied');
  }

  const seen = new Set<string>();
  for (const story of request.stories) {
    if (seen.has(story.id)) {
      problems.push(`duplicate story id "${story.id}"`);
    }
    seen.add(story.id);
    if (story.kind !== request.slot.kind) {
      problems.push(
        `story "${story.id}" has kind ${story.kind}, which does not match slot kind ${request.slot.kind}`,
      );
    }
  }

  if (
    !Number.isFinite(request.slot.durationSeconds) ||
    request.slot.durationSeconds <= 0
  ) {
    problems.push('slot duration must be a positive number of seconds');
  }

  return problems;
}

const VOCAL_TAG_SET: ReadonlySet<string> = new Set(VOCAL_TAGS);
const ANGLE_RUN = /<[^<>\r\n]*>/g;
/** Characters that make an adjacent tag part of a word, another tag, or malformed markup. */
const TOKEN_BOUNDARY_GLUE = /[\p{L}\p{M}\p{N}_<>]/u;

/**
 * Every angle-bracket run is an exact official tag and must sit at a token
 * boundary (not glued to a letter or digit). Runs containing spaces are checked
 * whole, before any word counting.
 */
export function describeVocalTagProblems(text: string): string[] {
  const problems: string[] = [];
  let match: RegExpExecArray | null;
  ANGLE_RUN.lastIndex = 0;
  while ((match = ANGLE_RUN.exec(text)) !== null) {
    const raw = match[0];
    if (!VOCAL_TAG_SET.has(raw)) {
      problems.push(`unknown vocal tag "${raw}"`);
      continue;
    }
    const before = match.index === 0 ? '' : text[match.index - 1];
    const after = text[match.index + raw.length] ?? '';
    if (TOKEN_BOUNDARY_GLUE.test(before) || TOKEN_BOUNDARY_GLUE.test(after)) {
      problems.push(
        `vocal tag "${raw}" must be separated from neighbouring words`,
      );
    }
  }
  const withoutRuns = text.replace(ANGLE_RUN, '');
  if (/[<>]/.test(withoutRuns)) {
    problems.push('text contains a stray or unclosed angle bracket');
  }
  return problems;
}

export function stripVocalTags(text: string): string {
  return text.replace(ANGLE_RUN, (raw) => (VOCAL_TAG_SET.has(raw) ? '' : raw));
}

export function countSpokenWords(turns: Pick<ScriptTurn, 'text'>[]): number {
  return turns.reduce(
    (sum, turn) =>
      sum + stripVocalTags(turn.text).split(/\s+/).filter(Boolean).length,
    0,
  );
}

export interface ValidateWriterReplyInput {
  request: ScriptRequest;
  reply: WriterScriptReply;
  outline?: string;
}

export type BuildScriptResult =
  { valid: true; script: Script } | { valid: false; problems: string[] };

/**
 * The only way a writer reply plus its request context becomes an accepted
 * Script. Pure: no I/O, no clock and no parsing of prose or fences.
 */
export function buildScriptFromReply(
  input: ValidateWriterReplyInput,
): BuildScriptResult {
  const { request, reply, outline } = input;
  const problems = describeRequestProblems(request);
  const allowed = allowedSpeakersForRequest(request);
  const turns: ScriptTurn[] = reply.turns.map((turn) => ({
    ...turn,
    speaker: normalizeSpeakerForCast(turn.speaker, allowed),
  }));

  if (request.slot.kind === 'call_in') {
    if (outline === undefined) {
      problems.push('call-in script is missing its outline');
    } else {
      const outlineProblem = describeOutlineProblem(outline);
      if (outlineProblem !== null) {
        problems.push(`outline is invalid: ${outlineProblem}`);
      }
    }
  } else if (outline !== undefined) {
    problems.push('news_roundup scripts do not have an outline');
  }

  if (turns.length < MIN_SCRIPT_TURNS) {
    problems.push(
      `script has ${turns.length} turns, and at least ${MIN_SCRIPT_TURNS} are required`,
    );
  }

  turns.forEach((turn, index) => {
    if (turn.text.trim().length === 0) {
      problems.push(`turn ${index + 1} (${turn.speaker}) is empty`);
    }
    for (const problem of describeVocalTagProblems(turn.text)) {
      problems.push(`turn ${index + 1}: ${problem}`);
    }
  });

  for (const turn of turns) {
    if (!allowed.includes(turn.speaker)) {
      problems.push(
        `speaker "${turn.speaker}" is not allowed for ${request.slot.kind} (allowed: ${allowed.join(', ')})`,
      );
    }
  }

  const present = new Set(turns.map((turn) => turn.speaker));
  for (const speaker of requiredSpeakersForRequest(request)) {
    if (!present.has(speaker)) {
      problems.push(`missing required speaker(s): ${speaker}`);
    }
  }

  if (request.slot.kind === 'news_roundup') {
    const scriptText = turns
      .map((turn) => turn.text)
      .join('\n')
      .toLowerCase();
    for (const story of request.stories) {
      const terms = creditTerms(story);
      if (terms.length === 0) {
        problems.push(
          `story "${story.id}" has no publication or source to credit`,
        );
        continue;
      }
      if (!terms.some((term) => scriptText.includes(term.toLowerCase()))) {
        problems.push(
          `story "${story.id}" is missing its credit; name its publication or source (expected one of: ${terms.map((term) => `"${term}"`).join(', ')})`,
        );
      }
    }
  }

  if (
    Number.isFinite(request.slot.durationSeconds) &&
    request.slot.durationSeconds > 0
  ) {
    const budget = wordBudgetForDuration(request.slot.durationSeconds);
    const words = countSpokenWords(turns);
    if (words < budget.minWords) {
      problems.push(
        `script has ${words} words, below the ${budget.minWords}-word floor for ${request.slot.durationSeconds}s (target ${budget.targetWords} words)`,
      );
    } else if (words > budget.maxWords) {
      problems.push(
        `script has ${words} words, above the ${budget.maxWords}-word ceiling for ${request.slot.durationSeconds}s (target ${budget.targetWords} words)`,
      );
    }
  }

  const continuity = readContinuityDirective(request.continuityDirective);
  const openingProblem = describeOpeningProblem(
    continuity.kind,
    turns[0]?.text ?? '',
  );
  if (openingProblem !== null) {
    problems.push(`the opening does not fit the show: ${openingProblem}`);
  }

  if (request.slot.kind === 'call_in' && outline === undefined) {
    return { valid: false, problems };
  }

  const candidate: Script =
    request.slot.kind === 'call_in'
      ? {
          slotId: request.slot.id,
          kind: 'call_in',
          storyIds: request.stories.map((story) => story.id),
          outline: outline ?? '',
          turns,
        }
      : {
          slotId: request.slot.id,
          kind: 'news_roundup',
          storyIds: request.stories.map((story) => story.id),
          outline: null,
          turns,
        };

  const shape = scriptSchema.safeParse(candidate);
  if (!shape.success) {
    for (const issue of shape.error.issues) {
      problems.push(
        `script shape: ${issue.path.join('.') || 'script'}: ${issue.message}`,
      );
    }
  }

  for (const problem of describeScriptInvariantProblems(candidate)) {
    if (!problems.includes(problem)) problems.push(problem);
  }

  return problems.length === 0
    ? { valid: true, script: shape.success ? shape.data : candidate }
    : { valid: false, problems };
}

function creditTerms(story: ScriptRequest['stories'][number]): string[] {
  const terms = new Set<string>();
  for (const item of story.items) {
    if (item.itemKind === 'rss_article') {
      const publication = item.payload.publication.trim();
      if (publication) terms.add(publication);
    }
    const source = item.sourceName.trim();
    if (source) terms.add(source);
  }
  return [...terms];
}

/**
 * Request-independent rules shared by construction and stored-script decoding.
 * Word budget, credits and opening continuity need the original request and
 * cannot be checked here.
 */
export function describeScriptInvariantProblems(script: Script): string[] {
  const problems: string[] = [];
  if (script.turns.length < MIN_SCRIPT_TURNS) {
    problems.push(
      `script has ${script.turns.length} turns, and at least ${MIN_SCRIPT_TURNS} are required`,
    );
  }

  const allowed: readonly string[] =
    script.kind === 'call_in' ? CALL_IN_CAST : NEWS_CAST;
  for (const turn of script.turns) {
    if (!allowed.includes(turn.speaker)) {
      problems.push(
        `speaker "${turn.speaker}" is not allowed for ${script.kind} (allowed: ${allowed.join(', ')})`,
      );
    }
    for (const problem of describeVocalTagProblems(turn.text)) {
      problems.push(problem);
    }
  }

  const present = new Set(script.turns.map((turn) => turn.speaker));
  for (const speaker of allowed) {
    if (!present.has(speaker)) {
      problems.push(`missing required speaker(s): ${speaker}`);
    }
  }

  if (script.kind === 'call_in' && typeof script.outline === 'string') {
    const outlineProblem = describeOutlineProblem(script.outline);
    if (outlineProblem !== null) {
      problems.push(`outline is invalid: ${outlineProblem}`);
    }
  }

  return problems;
}
