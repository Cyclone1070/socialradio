import type { ScriptTurn } from './types/script.types';

export type ScriptParseErrorCode =
  | 'invalid-speaker'
  | 'insufficient-turns'
  | 'malformed-output'
  | 'invalid-turn'
  | 'empty';

export class ScriptParseError extends Error {
  constructor(
    message: string,
    readonly code: ScriptParseErrorCode,
    readonly speaker?: string,
  ) {
    super(message);
    this.name = 'ScriptParseError';
  }
}

export interface ParseDialogueOptions {
  allowedSpeakers: readonly string[];
  normalizeSpeaker?: (speaker: string) => string;
  minTurns?: number;
}

export interface ParsedWriterScript {
  turns: ScriptTurn[];
  outline?: string;
  storyIds?: string[];
}

type ExtractedOutput =
  { kind: 'json'; value: unknown } | { kind: 'text'; text: string };

type JsonResult = { ok: true; value: unknown } | { ok: false; error: string };

function tryParseJson(text: string): JsonResult {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractFence(
  raw: string,
): { content: string; language: string | null } | null {
  const match = /```[ \t]*([A-Za-z0-9_-]*)[ \t]*\r?\n?([\s\S]*?)```/.exec(raw);
  if (!match) return null;
  return {
    language: match[1] ? match[1].toLowerCase() : null,
    content: match[2] ?? '',
  };
}

function extractStructuredOutput(raw: string): ExtractedOutput {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'text', text: '' };

  const fence = extractFence(trimmed);
  if (fence) {
    const candidate = fence.content.trim();
    const looksLikeJson =
      fence.language === 'json' ||
      candidate.startsWith('{') ||
      candidate.startsWith('[');
    if (looksLikeJson) {
      const parsed = tryParseJson(candidate);
      if (parsed.ok) return { kind: 'json', value: parsed.value };
      throw new ScriptParseError(
        `Writer output is not valid JSON: ${parsed.error}`,
        'malformed-output',
      );
    }
    return { kind: 'text', text: candidate };
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = tryParseJson(trimmed);
    if (parsed.ok) return { kind: 'json', value: parsed.value };
    throw new ScriptParseError(
      `Writer output is not valid JSON: ${parsed.error}`,
      'malformed-output',
    );
  }

  const start = trimmed.indexOf('{');
  if (start >= 0) {
    const end = trimmed.lastIndexOf('}');
    if (end > start) {
      const parsed = tryParseJson(trimmed.slice(start, end + 1));
      if (parsed.ok) return { kind: 'json', value: parsed.value };
    }
  }

  return { kind: 'text', text: trimmed };
}

export function parseStructuredJson(raw: string): unknown {
  const extracted = extractStructuredOutput(raw);
  if (extracted.kind !== 'json') {
    throw new ScriptParseError(
      'Expected structured JSON output, but none could be parsed',
      'malformed-output',
    );
  }
  return extracted.value;
}

function normalizeSpeaker(
  speaker: string,
  options: ParseDialogueOptions,
): string {
  const trimmed = speaker.trim();
  return options.normalizeSpeaker ? options.normalizeSpeaker(trimmed) : trimmed;
}

function assertAllowedSpeaker(
  speaker: string,
  options: ParseDialogueOptions,
): string {
  const normalized = normalizeSpeaker(speaker, options);
  if (!options.allowedSpeakers.includes(normalized)) {
    throw new ScriptParseError(
      `Invalid speaker encountered in script: "${normalized}"`,
      'invalid-speaker',
      normalized,
    );
  }
  return normalized;
}

function parseTranscriptTurns(
  text: string,
  options: ParseDialogueOptions,
): ScriptTurn[] {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const turns: ScriptTurn[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/^[*\-\d.\s]+/, '').trim();
    if (
      line.startsWith('---') ||
      line.startsWith('===') ||
      line.startsWith('#') ||
      /^\[STEP \d/i.test(line)
    ) {
      continue;
    }

    const match = line.match(
      /^\*{0,2}\[?([A-Za-z-]+)(?:\s*\([^)]*\))?\]?\*{0,2}\s*:\*{0,2}\s*(.+)$/,
    );
    if (match) {
      const speaker = assertAllowedSpeaker(match[1], options);
      const turnText = match[2].replace(/^\*\*|\*\*$/g, '').trim();
      turns.push({ speaker, text: turnText });
      continue;
    }

    if (turns.length > 0) {
      turns[turns.length - 1].text += ` ${rawLine
        .replace(/^\*\*|\*\*$/g, '')
        .trim()}`;
    }
  }

  return turns;
}

function parseStructuredTurns(
  value: unknown,
  options: ParseDialogueOptions,
): ParsedWriterScript {
  let rawTurns: unknown;
  let outline: string | undefined;
  let storyIds: string[] | undefined;

  if (Array.isArray(value)) {
    rawTurns = value;
  } else if (isRecord(value)) {
    rawTurns = value.turns;
    if (value.outline !== undefined) {
      if (typeof value.outline !== 'string') {
        throw new ScriptParseError(
          'Structured writer output has an invalid outline',
          'malformed-output',
        );
      }
      outline = value.outline;
    }
    if (value.storyIds !== undefined) {
      if (
        !Array.isArray(value.storyIds) ||
        value.storyIds.some((id) => typeof id !== 'string')
      ) {
        throw new ScriptParseError(
          'Structured writer output has invalid storyIds',
          'malformed-output',
        );
      }
      storyIds = [...(value.storyIds as string[])];
    }
  } else {
    throw new ScriptParseError(
      'Structured writer output must be a JSON object or array',
      'malformed-output',
    );
  }

  if (!Array.isArray(rawTurns)) {
    throw new ScriptParseError(
      'Structured writer output must include a turns array',
      'malformed-output',
    );
  }

  const turns = rawTurns.map((entry, index) => {
    if (
      !isRecord(entry) ||
      typeof entry.speaker !== 'string' ||
      typeof entry.text !== 'string'
    ) {
      throw new ScriptParseError(
        `Structured writer output has invalid turns at index ${index}`,
        'invalid-turn',
      );
    }
    const speaker = assertAllowedSpeaker(entry.speaker, options);
    const text = entry.text.trim();
    if (!text) {
      throw new ScriptParseError(
        `Structured writer output has invalid turns at index ${index}: empty text`,
        'invalid-turn',
      );
    }
    return { speaker, text };
  });

  const parsed: ParsedWriterScript = { turns };
  if (outline !== undefined) parsed.outline = outline;
  if (storyIds !== undefined) parsed.storyIds = storyIds;
  return parsed;
}

function ensureMinTurns(
  turns: ScriptTurn[],
  options: ParseDialogueOptions,
): void {
  const minTurns = options.minTurns ?? 1;
  if (turns.length < minTurns) {
    throw new ScriptParseError(
      `Script generated insufficient valid turns (${turns.length})`,
      'insufficient-turns',
    );
  }
}

export function parseWriterScriptOutput(
  raw: string,
  options: ParseDialogueOptions,
): ParsedWriterScript {
  const extracted = extractStructuredOutput(raw);
  const parsed =
    extracted.kind === 'json'
      ? parseStructuredTurns(extracted.value, options)
      : { turns: parseTranscriptTurns(extracted.text, options) };
  ensureMinTurns(parsed.turns, options);
  return parsed;
}

export function parseOutlineOutput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ScriptParseError('outline answer came back empty', 'empty');
  }

  const fence = extractFence(trimmed);
  let candidate = fence ? fence.content.trim() : trimmed;
  if (!candidate) {
    throw new ScriptParseError('outline answer came back empty', 'empty');
  }

  if (candidate.startsWith('{') || candidate.startsWith('[')) {
    const parsed = tryParseJson(candidate);
    if (parsed.ok) {
      if (typeof parsed.value === 'string') {
        candidate = parsed.value;
      } else if (
        isRecord(parsed.value) &&
        typeof parsed.value.outline === 'string'
      ) {
        candidate = parsed.value.outline;
      } else {
        throw new ScriptParseError(
          'Structured outline output must include an outline string',
          'malformed-output',
        );
      }
    } else if (fence?.language === 'json') {
      throw new ScriptParseError(
        `Outline output is not valid JSON: ${parsed.error}`,
        'malformed-output',
      );
    }
  }

  const outline = candidate.trim();
  if (!outline) {
    throw new ScriptParseError('outline answer came back empty', 'empty');
  }
  return outline;
}
