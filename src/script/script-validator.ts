import type { ScriptRequest, ScriptTurn } from './types/script.types';
import { describeOpeningProblem, readContinuityDirective } from './opening';

export const CALL_IN_CAST = ['Nina', 'Sam', 'Caller'] as const;
export const NEWS_BASE_CAST = ['Bob'] as const;
export const NEWS_CAST = ['Bob', 'Reporter'] as const;
export const MIN_SCRIPT_TURNS = 5;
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
  return request.slot.allowFieldReporter && request.reporterStoryId
    ? [...NEWS_CAST]
    : [...NEWS_BASE_CAST];
}

export function requiredSpeakersForRequest(request: ScriptRequest): string[] {
  if (request.slot.kind === 'call_in') return [...CALL_IN_CAST];
  return request.slot.allowFieldReporter && request.reporterStoryId
    ? [...NEWS_CAST]
    : [...NEWS_BASE_CAST];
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
  const pickedIds = request.stories.map((story) => story.id);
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

  if (request.reporterStoryId !== undefined) {
    if (request.slot.kind !== 'news_roundup') {
      problems.push('reporterStoryId is only valid for news_roundup slots');
    } else {
      if (!pickedIds.includes(request.reporterStoryId)) {
        problems.push(
          `reporterStoryId "${request.reporterStoryId}" is not one of the picked stories`,
        );
      }
      if (!request.slot.allowFieldReporter) {
        problems.push(
          `slot "${request.slot.id}" does not allow a field reporter`,
        );
      }
    }
  }

  return problems;
}

export function countSpokenWords(turns: ScriptTurn[]): number {
  return turns.reduce(
    (sum, turn) => sum + turn.text.split(/\s+/).filter(Boolean).length,
    0,
  );
}

export interface ValidateScriptInput {
  request: ScriptRequest;
  turns: ScriptTurn[];
  outline?: string;
  claimedStoryIds?: string[];
}

export interface ScriptValidationResult {
  valid: boolean;
  problems: string[];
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

export function validateScript(
  input: ValidateScriptInput,
): ScriptValidationResult {
  const { request, turns, outline, claimedStoryIds } = input;
  const problems = describeRequestProblems(request);

  if (outline !== undefined) {
    const outlineProblem = describeOutlineProblem(outline);
    if (outlineProblem !== null) {
      problems.push(`outline is invalid: ${outlineProblem}`);
    }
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
  });

  const allowed = allowedSpeakersForRequest(request);
  for (const turn of turns) {
    if (!allowed.includes(turn.speaker)) {
      problems.push(
        `speaker "${turn.speaker}" is not allowed for ${request.slot.kind} (allowed: ${allowed.join(', ')})`,
      );
    }
  }

  const present = new Set(turns.map((turn) => turn.speaker));
  const required = requiredSpeakersForRequest(request);
  for (const speaker of required) {
    if (present.has(speaker)) continue;
    if (speaker === 'Reporter' && request.reporterStoryId) {
      problems.push(
        `reporter story "${request.reporterStoryId}" was picked but the script has no Reporter turn`,
      );
    } else {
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

  if (claimedStoryIds) {
    const picked = new Set(request.stories.map((story) => story.id));
    for (const id of claimedStoryIds) {
      if (!picked.has(id)) {
        problems.push(`writer referenced unpicked story id "${id}"`);
      }
    }
  }

  return { valid: problems.length === 0, problems };
}
