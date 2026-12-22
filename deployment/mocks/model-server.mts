/**
 * Tier 1 OpenAI-compatible mock for the two model boundaries the app uses:
 *
 * - the typed story quality gate (AI SDK + @ai-sdk/deepseek, non-streaming
 *   /chat/completions with JSON output), and
 * - writer/reviewer structured calls through the same AI SDK adapter (same
 *   /chat/completions endpoint with JSON output).
 *
 * It inspects the system/user prompts the real app builds and returns the
 * shape those parsers require: gate decisions with known reason codes, a
 * STEP 1..4 outline, JSON dialogue turns within the slot word budget, and
 * reviewer JSON. It never authenticates or reaches the network.
 *   GET  /models             OpenAI-style model list
 *   POST /chat/completions   and /v1/chat/completions
 *   GET  /__control          current controls and call counters
 *   POST /__control          { mode, delayMs, gateMode, writerMode,
 *                            reviewerMode, reset }
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

const PORT = Number(process.env.MOCK_PORT ?? process.env.STUB_PORT ?? 4010);
const DEFAULT_MODEL = process.env.MOCK_MODEL ?? 'mock-gate-model';

type GateMode = 'good' | 'bad' | 'invalid' | 'invalid-once' | 'error';
type WriterMode =
  | 'normal'
  | 'contradict'
  | 'invalid'
  | 'invalid-once'
  | 'invalid-dialogue-once'
  | 'error';
type ReviewerMode =
  | 'satisfied'
  | 'needs-revision-once'
  | 'needs-revision'
  | 'invalid'
  | 'invalid-once'
  | 'error';

let gateMode: GateMode = 'good';
let writerMode: WriterMode = 'normal';
let reviewerMode: ReviewerMode = 'satisfied';
let delayMs = Number(process.env.MOCK_DELAY_MS ?? 0);
let gateInvalidOnceLeft = 0;
let writerInvalidOnceLeft = 0;
let writerInvalidDialogueOnceLeft = 0;
let reviewerInvalidOnceLeft = 0;
let gateCalls = 0;
let writerCalls = 0;
let reviewerCalls = 0;
let gateImages = 0;
let writerImages = 0;
let reviewerImages = 0;
let gateImageCalls = 0;
let writerImageCalls = 0;
let reviewerImageCalls = 0;
let completions = 0;

interface ChatMessage {
  role?: unknown;
  content?: unknown;
}

interface SlotInfo {
  kind: 'call_in' | 'news_roundup';
  targetWords: number;
  minWords: number;
  maxWords: number;
  continuityKind:
    'open-the-show' | 'welcome-back' | 'pick-up-the-thread' | undefined;
  credits: string[];
  titles: string[];
}

const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      try {
        const parsed: unknown = JSON.parse(raw || '{}');
        resolve(
          typeof parsed === 'object' &&
            parsed !== null &&
            !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {},
        );
      } catch {
        resolve({});
      }
    });
  });

const json = (res: ServerResponse, status: number, body: unknown): void => {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
};

const contentText = (content: unknown): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          typeof part === 'object' &&
          part !== null &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('\n');
  }
  return '';
};

const normalizeMessages = (value: unknown): ChatMessage[] => {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is ChatMessage =>
      typeof entry === 'object' && entry !== null,
  );
};

const imageParts = (messages: ChatMessage[]): number => {
  let count = 0;
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue;
    for (const rawPart of message.content) {
      if (typeof rawPart !== 'object' || rawPart === null) continue;
      const part = rawPart as {
        type?: unknown;
        image_url?: { url?: unknown };
      };
      if (
        part.type === 'image_url' &&
        typeof part.image_url?.url === 'string' &&
        /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
          part.image_url.url,
        )
      ) {
        count += 1;
      }
    }
  }
  return count;
};

const systemText = (messages: ChatMessage[]): string =>
  messages
    .filter((m) => m.role === 'system' || m.role === 'developer')
    .map((m) => contentText(m.content))
    .join('\n');

const lastUserText = (messages: ChatMessage[]): string => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'user') return contentText(message.content);
  }
  return '';
};

type RequestKind = 'gate' | 'writer' | 'reviewer' | 'unknown';

const classifyRequest = (messages: ChatMessage[]): RequestKind => {
  const system = systemText(messages);
  const user = lastUserText(messages);
  if (
    system.includes('Social Radio story gate') ||
    user.includes('Judge the complete stored material for exactly one story')
  ) {
    return 'gate';
  }
  if (
    system.includes('Social Radio script reviewer') ||
    user.includes('=== SCRIPT TO REVIEW ===')
  ) {
    return 'reviewer';
  }
  if (
    system.includes('Social Radio script writer') ||
    user.includes('=== SLOT BRIEF ===') ||
    user.includes('=== CALL-IN OUTLINE TASK ===') ||
    user.includes('=== SCRIPT WRITING TASK ===')
  ) {
    return 'writer';
  }
  return 'unknown';
};

const gateDecision = (
  mode: 'good' | 'bad' | 'invalid',
  user: string,
): string => {
  if (mode === 'invalid') {
    // Valid JSON but schema-invalid: the gate adapter's rejected-answer retry
    // path sees real text and the next request is answered normally.
    return JSON.stringify({
      verdict: 'good',
      score: 'high',
      reasonCodes: [],
      reason: '',
    });
  }
  const isNews = /^Kind: news_roundup\s*$/m.test(user);
  if (mode === 'bad') {
    return JSON.stringify({
      verdict: 'bad',
      score: 24,
      reasonCodes: isNews
        ? ['rumour', 'unclear']
        : ['thin_material', 'unclear'],
      reason: 'The stored material is too thin or unclear to carry a segment.',
    });
  }
  if (isNews) {
    return JSON.stringify({
      verdict: 'good',
      score: 86,
      reasonCodes: [
        'recent',
        'important',
        'clear',
        'named_publication',
        'safe_to_credit',
      ],
      reason:
        'The stored reporting is recent, clear and credited to a named publication.',
    });
  }
  return JSON.stringify({
    verdict: 'good',
    score: 84,
    reasonCodes: [
      'clear_stakes',
      'clear_dilemma',
      'concrete_details',
      'caller_could_carry',
    ],
    reason:
      'The stored thread has clear stakes, a concrete dilemma and enough detail for a caller to carry.',
  });
};

const activeGateMode = (): 'good' | 'bad' | 'invalid' | 'error' => {
  if (gateMode === 'invalid-once') {
    if (gateInvalidOnceLeft > 0) {
      gateInvalidOnceLeft -= 1;
      return 'invalid';
    }
    return 'good';
  }
  return gateMode;
};

const parseSlot = (user: string, system: string): SlotInfo => {
  const kindMatch = /^Kind: (call_in|news_roundup)\s*$/m.exec(user);
  const kind: SlotInfo['kind'] = kindMatch
    ? (kindMatch[1] as SlotInfo['kind'])
    : /news roundup/i.test(system)
      ? 'news_roundup'
      : 'call_in';

  const durationMatch = /^Duration: ([0-9.]+) seconds\s*$/m.exec(user);
  const duration = durationMatch ? Number(durationMatch[1]) : 60;
  const computedTarget = Math.max(
    1,
    Math.round(
      ((Number.isFinite(duration) && duration > 0 ? duration : 60) / 60) * 150,
    ),
  );
  const budgetMatch =
    /^Target spoken words: (\d+) \(acceptable range (\d+)-(\d+)\)\s*$/m.exec(
      user,
    );
  const targetWords = budgetMatch ? Number(budgetMatch[1]) : computedTarget;
  const minWords = budgetMatch
    ? Number(budgetMatch[2])
    : Math.max(1, Math.floor(targetWords * 0.5));
  const maxWords = budgetMatch
    ? Number(budgetMatch[3])
    : Math.max(minWords, Math.ceil(targetWords * 1.5));

  const continuityMatch =
    /^Continuity directive(?: \[([a-z-]+)\])?: (.+)$/m.exec(user);
  const rawContinuityKind = continuityMatch?.[1];
  const continuityKind: SlotInfo['continuityKind'] =
    rawContinuityKind === 'open-the-show' ||
    rawContinuityKind === 'welcome-back' ||
    rawContinuityKind === 'pick-up-the-thread'
      ? rawContinuityKind
      : undefined;

  const credits: string[] = [];
  const titles: string[] = [];
  const storyPieces = user.split(/^=== STORY /m).slice(1);
  for (const piece of storyPieces) {
    const newline = piece.indexOf('\n');
    const body = newline >= 0 ? piece.slice(newline + 1) : piece;
    const title = /^Story title: (.+)$/m.exec(body)?.[1]?.trim();
    if (title) titles.push(title);
    const publication = /^Publication: (.+)$/m.exec(body)?.[1]?.trim();
    const source = /^Source: (.+?)\s+\([^)]*\)\s*$/m.exec(body)?.[1]?.trim();
    // Stored publicationName is the RSS source's configured name and is the
    // term the validator accepts; fall back to Source when it is absent.
    const credit = publication || source;
    if (credit && !credits.includes(credit)) credits.push(credit);
  }

  return {
    kind,
    targetWords,
    minWords,
    maxWords,
    continuityKind,
    credits,
    titles,
  };
};

const openingLine = (
  kind: SlotInfo['continuityKind'],
  contradict: boolean,
): string => {
  if (!kind) return 'Good evening, everyone.';
  if (contradict) {
    return kind === 'welcome-back'
      ? 'Welcome to the show, everyone.'
      : 'Welcome back to the show, everyone.';
  }
  switch (kind) {
    case 'open-the-show':
      return 'Good evening, and welcome to the first conversation of the show.';
    case 'welcome-back':
      return 'Welcome back to the show, everyone.';
    case 'pick-up-the-thread':
      return 'We are picking up the thread from our last conversation.';
  }
};

const countWords = (text: string): number =>
  text.split(/\s+/).filter(Boolean).length;

const totalWords = (turns: { text: string }[]): number =>
  turns.reduce((sum, turn) => sum + countWords(turn.text), 0);

const FILLERS = [
  'We are staying with this story and will bring you more details as they become clear.',
  'The next step is to keep asking careful questions and listening closely to the people involved.',
  'That is the part of the story we want to understand better together.',
  'Thank you for listening, and we will keep following what happens next.',
];

const fitWordBudget = (
  turns: { speaker: string; text: string }[],
  slot: SlotInfo,
): void => {
  const maxWords = Math.max(slot.minWords, slot.maxWords);
  let total = totalWords(turns);

  if (total > maxWords) {
    for (
      let index = turns.length - 1;
      index >= 0 && total > maxWords;
      index -= 1
    ) {
      const words = turns[index].text.split(/\s+/).filter(Boolean);
      const floor = index === 0 ? Math.min(6, words.length) : 1;
      while (words.length > floor && total > maxWords) {
        words.pop();
        total -= 1;
      }
      turns[index].text = words.join(' ');
    }
  }

  let fillerIndex = 0;
  while (total < slot.targetWords && total < maxWords) {
    const sentence = FILLERS[fillerIndex % FILLERS.length];
    fillerIndex += 1;
    const words = sentence.split(/\s+/);
    const room = maxWords - total;
    const chosen =
      words.length <= room ? sentence : words.slice(0, room).join(' ');
    if (!chosen) break;
    const targetTurn = 1 + ((fillerIndex - 1) % Math.max(1, turns.length - 1));
    const index = Math.min(turns.length - 1, targetTurn);
    turns[index].text = `${turns[index].text} ${chosen}`.trim();
    total += countWords(chosen);
  }

  while (total < slot.minWords && total < maxWords) {
    const index = Math.min(
      turns.length - 1,
      1 + (fillerIndex % Math.max(1, turns.length - 1)),
    );
    fillerIndex += 1;
    turns[index].text = `${turns[index].text} Thank you.`.trim();
    total += 2;
  }
};

const buildOutline = (slot: SlotInfo): string => {
  const topic = slot.titles[0] ?? 'the picked story';
  return [
    '## STEP 1: HOST INTRO & HOOK',
    `Nina introduces ${topic} and frames the question for listeners.`,
    '',
    '## STEP 2: CALLER NARRATIVE BEATS',
    'Caller explains the situation, its concrete details and what has already happened.',
    '',
    '## STEP 3: ROOM DYNAMICS & ANGLE EXTENSION',
    'Sam and Nina test the caller account and widen the dilemma.',
    '',
    '## STEP 4: VERDICT & OUTRO',
    'The room lands on a clear verdict and Nina signs off.',
  ].join('\n');
};

const buildDialogue = (
  slot: SlotInfo,
  contradict: boolean,
): { speaker: string; text: string }[] => {
  const opening = openingLine(slot.continuityKind, contradict);
  const firstTitle = slot.titles[0] ?? 'the story we are covering today';
  if (slot.kind === 'call_in') {
    const turns = [
      {
        speaker: 'Nina',
        text: `${opening} We are talking about ${firstTitle}.`,
      },
      {
        speaker: 'Sam',
        text: 'I have been reading the details, and there is a real dilemma here for everyone involved.',
      },
      {
        speaker: 'Caller',
        text: 'I called in because this situation sounds familiar, and I want to share what stood out to me in the details.',
      },
      {
        speaker: 'Nina',
        text: 'That detail matters, because it shows how quickly a small decision can turn into a serious problem.',
      },
      {
        speaker: 'Caller',
        text: 'I would want to know what the right step is before things get worse for anyone else.',
      },
      {
        speaker: 'Sam',
        text: 'The practical question is what a person can do first, and who they should ask for help.',
      },
      {
        speaker: 'Nina',
        text: 'Thank you for listening, and we will keep following this story for you.',
      },
    ];
    fitWordBudget(turns, slot);
    return turns.map((turn) => ({ ...turn, delivery: { style: 'warm' } }));
  }

  const credits = slot.credits.length > 0 ? slot.credits : ['our news desk'];
  const turns = [
    {
      speaker: 'Bob',
      text: `${opening} Here is your news roundup.`,
    },
    {
      speaker: 'Bob',
      text: `We begin with reporting from ${credits.join(', ')}.`,
    },
    {
      speaker: 'Bob',
      text: 'The report gives us a clear picture of what changed and why it matters today.',
    },
    {
      speaker: 'Bob',
      text: 'The wider context matters too, so let us look at what happens next.',
    },
    {
      speaker: 'Bob',
      text: 'Thank you for listening, and we will see you next time.',
    },
  ];
  fitWordBudget(turns, slot);
  return turns.map((turn) => ({ ...turn, delivery: { style: 'warm' } }));
};

const writerContent = (
  system: string,
  user: string,
): { status: number; content?: string } => {
  const slot = parseSlot(user, system);
  const isOutline = user.includes('=== CALL-IN OUTLINE TASK ===');
  const isDialogue = user.includes('=== SCRIPT WRITING TASK ===');
  let mode: 'normal' | 'contradict' | 'invalid' | 'error' =
    writerMode === 'contradict' ||
    writerMode === 'invalid' ||
    writerMode === 'error'
      ? writerMode
      : 'normal';
  if (writerMode === 'invalid-once' && writerInvalidOnceLeft > 0) {
    writerInvalidOnceLeft -= 1;
    mode = 'invalid';
  }
  if (
    writerMode === 'invalid-dialogue-once' &&
    isDialogue &&
    writerInvalidDialogueOnceLeft > 0
  ) {
    writerInvalidDialogueOnceLeft -= 1;
    mode = 'invalid';
  }
  if (mode === 'error') return { status: 500 };
  if (mode === 'invalid') {
    return { status: 200, content: 'I cannot write that script right now.' };
  }
  if (isOutline) {
    return {
      status: 200,
      content: JSON.stringify({ outline: buildOutline(slot) }),
    };
  }
  return {
    status: 200,
    content: JSON.stringify({
      turns: buildDialogue(slot, mode === 'contradict'),
    }),
  };
};

const activeReviewerMode = ():
  Exclude<ReviewerMode, 'invalid-once'> | 'invalid-once' => {
  if (reviewerMode === 'invalid-once') {
    if (reviewerInvalidOnceLeft > 0) {
      reviewerInvalidOnceLeft -= 1;
      return 'invalid-once';
    }
    return 'satisfied';
  }
  return reviewerMode;
};

const reviewNeedsRevision = (): string =>
  JSON.stringify({
    issues: [
      {
        severity: 'should_fix',
        issue:
          'The script should name the credited publication more clearly in the opening turns.',
        suggestion:
          'Add an explicit attribution to the publication early in the script.',
      },
    ],
  });

const reviewerContent = (
  user: string,
): { status: number; content?: string } => {
  const mode = activeReviewerMode();
  if (mode === 'error') return { status: 500 };
  if (mode === 'invalid' || mode === 'invalid-once') {
    return { status: 200, content: 'The script looks good to me overall.' };
  }
  if (mode === 'needs-revision') {
    return { status: 200, content: reviewNeedsRevision() };
  }
  if (mode === 'needs-revision-once' && user.includes('No prior reviews.')) {
    return { status: 200, content: reviewNeedsRevision() };
  }
  return {
    status: 200,
    content: JSON.stringify({ issues: [] }),
  };
};

const requestedToolName = (
  raw: Record<string, unknown>,
): string | undefined => {
  if (!Array.isArray(raw.tools)) return undefined;
  for (const entry of raw.tools) {
    if (typeof entry !== 'object' || entry === null) continue;
    const fn = (entry as { function?: unknown }).function;
    if (typeof fn !== 'object' || fn === null) continue;
    const name = (fn as { name?: unknown }).name;
    if (typeof name === 'string' && name.length > 0) return name;
  }
  return undefined;
};

const sendCompletion = (
  res: ServerResponse,
  model: string,
  stream: boolean,
  content: string,
  toolName?: string,
): void => {
  const id = `mock-completion-${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
  if (!stream) {
    json(res, 200, {
      id,
      object: 'chat.completion',
      created,
      model,
      choices: [
        {
          index: 0,
          finish_reason: toolName ? 'tool_calls' : 'stop',
          message: toolName
            ? {
                role: 'assistant',
                content: null,
                tool_calls: [
                  {
                    id: `mock-call-${Date.now()}`,
                    type: 'function',
                    function: { name: toolName, arguments: content },
                  },
                ],
              }
            : { role: 'assistant', content },
        },
      ],
      usage,
    });
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const chunk = (
    choices: unknown,
    extra: Record<string, unknown> = {},
  ): void => {
    res.write(
      `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices, ...extra })}\n\n`,
    );
  };
  if (toolName) {
    chunk([
      {
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: `mock-call-${Date.now()}`,
              type: 'function',
              function: { name: toolName, arguments: content },
            },
          ],
        },
        finish_reason: null,
      },
    ]);
    chunk([{ index: 0, delta: {}, finish_reason: 'tool_calls' }]);
  } else {
    if (content.length > 0) {
      const size = Math.max(1, Math.ceil(content.length / 3));
      for (let offset = 0; offset < content.length; offset += size) {
        const piece = content.slice(offset, offset + size);
        chunk([
          {
            index: 0,
            delta: {
              role: offset === 0 ? 'assistant' : undefined,
              content: piece,
            },
            finish_reason: null,
          },
        ]);
      }
    }
    chunk([{ index: 0, delta: {}, finish_reason: 'stop' }]);
  }
  chunk([], { usage });
  res.write('data: [DONE]\n\n');
  res.end();
};

const serializeControl = (): Record<string, unknown> => ({
  mode: writerMode === 'contradict' ? 'contradict' : 'normal',
  contradict: writerMode === 'contradict',
  delayMs,
  completions,
  gateMode,
  writerMode,
  reviewerMode,
  gateCalls,
  writerCalls,
  reviewerCalls,
  gateImages,
  writerImages,
  reviewerImages,
  gateImageCalls,
  writerImageCalls,
  reviewerImageCalls,
});

const applyControl = (control: Record<string, unknown>): void => {
  if (control.reset === true) {
    gateMode = 'good';
    writerMode = 'normal';
    reviewerMode = 'satisfied';
    delayMs = 0;
    gateInvalidOnceLeft = 0;
    writerInvalidOnceLeft = 0;
    writerInvalidDialogueOnceLeft = 0;
    reviewerInvalidOnceLeft = 0;
    gateCalls = 0;
    writerCalls = 0;
    reviewerCalls = 0;
    gateImages = 0;
    writerImages = 0;
    reviewerImages = 0;
    gateImageCalls = 0;
    writerImageCalls = 0;
    reviewerImageCalls = 0;
    completions = 0;
  }
  if (typeof control.delayMs === 'number' && Number.isFinite(control.delayMs)) {
    delayMs = Math.max(0, control.delayMs);
  }
  if (typeof control.mode === 'string') {
    writerMode = control.mode === 'contradict' ? 'contradict' : 'normal';
  }
  const gateValue = control.gateMode ?? control.gate;
  if (typeof gateValue === 'string') {
    if (
      gateValue === 'good' ||
      gateValue === 'bad' ||
      gateValue === 'invalid' ||
      gateValue === 'invalid-once' ||
      gateValue === 'error'
    ) {
      gateMode = gateValue;
      if (gateValue === 'invalid-once') gateInvalidOnceLeft = 1;
    }
  }
  const writerValue = control.writerMode ?? control.writer;
  if (typeof writerValue === 'string') {
    if (
      writerValue === 'normal' ||
      writerValue === 'contradict' ||
      writerValue === 'invalid' ||
      writerValue === 'invalid-once' ||
      writerValue === 'invalid-dialogue-once' ||
      writerValue === 'error'
    ) {
      writerMode = writerValue;
      if (writerValue === 'invalid-once') writerInvalidOnceLeft = 1;
      if (writerValue === 'invalid-dialogue-once') {
        writerInvalidDialogueOnceLeft = 1;
      }
    }
  }
  const reviewerValue = control.reviewerMode ?? control.reviewer;
  if (typeof reviewerValue === 'string') {
    if (
      reviewerValue === 'satisfied' ||
      reviewerValue === 'needs-revision-once' ||
      reviewerValue === 'needs-revision' ||
      reviewerValue === 'invalid' ||
      reviewerValue === 'invalid-once' ||
      reviewerValue === 'error'
    ) {
      reviewerMode = reviewerValue;
      if (reviewerValue === 'invalid-once') reviewerInvalidOnceLeft = 1;
    }
  }
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  process.stdout.write(`${req.method ?? 'GET'} ${url.pathname}${url.search}\n`);

  if (req.method === 'GET' && path === '/health') {
    return json(res, 200, { status: 'ok' });
  }

  if (req.method === 'GET' && (path === '/models' || path === '/v1/models')) {
    return json(res, 200, {
      object: 'list',
      data: [
        { id: DEFAULT_MODEL, object: 'model', owned_by: 'mock' },
        { id: 'mock-writer-model', object: 'model', owned_by: 'mock' },
        { id: 'mock-reviewer-model', object: 'model', owned_by: 'mock' },
      ],
    });
  }

  if (path === '/__control') {
    if (req.method === 'GET') return json(res, 200, serializeControl());
    if (req.method === 'POST') {
      return readBody(req).then((control) => {
        applyControl(control);
        json(res, 200, serializeControl());
      });
    }
  }

  if (req.method === 'POST' && path === '/v1/systemone') {
    return readBody(req).then((raw: any) => {
      gateCalls += 1;
      const mode = activeGateMode();
      if (mode === 'error') {
        return json(res, 500, {
          error: { message: 'gate mock provider failure' },
        });
      }
      if (mode === 'invalid') {
        return json(res, 200, {
          answers: { good_seed: { type: 'noul', noul: 'not-a-number' } },
        });
      }
      const noul = mode === 'bad' ? 0.08 : 0.92;
      return json(res, 200, {
        model: typeof raw.model === 'string' ? raw.model : 'jev-mock',
        answers: { good_seed: { type: 'noul', noul } },
        usage: { input_tokens: 1, output_tokens: 1 },
      });
    });
  }

  if (
    req.method !== 'POST' ||
    (path !== '/chat/completions' && path !== '/v1/chat/completions')
  ) {
    return json(res, 404, {
      error: { message: `no mock route for ${url.pathname}` },
    });
  }

  return readBody(req).then(async (raw) => {
    const messages = normalizeMessages(raw.messages);
    const model = typeof raw.model === 'string' ? raw.model : DEFAULT_MODEL;
    const stream = raw.stream === true;
    const toolName = requestedToolName(raw);
    const kind = classifyRequest(messages);
    const user = lastUserText(messages);
    const system = systemText(messages);
    const images = imageParts(messages);
    completions += 1;
    if (delayMs > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }

    if (kind === 'gate') {
      gateCalls += 1;
      gateImages += images;
      if (images > 0) gateImageCalls += 1;
      const mode = activeGateMode();
      if (mode === 'error') {
        return json(res, 500, {
          error: {
            message: 'gate mock provider failure',
            type: 'server_error',
          },
        });
      }
      return sendCompletion(res, model, stream, gateDecision(mode, user));
    }

    if (kind === 'writer') {
      writerCalls += 1;
      writerImages += images;
      if (images > 0) writerImageCalls += 1;
      const result = writerContent(system, user);
      if (result.status !== 200 || result.content === undefined) {
        return json(res, 500, {
          error: {
            message: 'writer mock provider failure',
            type: 'server_error',
          },
        });
      }
      return sendCompletion(res, model, stream, result.content, toolName);
    }

    if (kind === 'reviewer') {
      reviewerCalls += 1;
      reviewerImages += images;
      if (images > 0) reviewerImageCalls += 1;
      const result = reviewerContent(user);
      if (result.status !== 200 || result.content === undefined) {
        return json(res, 500, {
          error: {
            message: 'reviewer mock provider failure',
            type: 'server_error',
          },
        });
      }
      return sendCompletion(res, model, stream, result.content, toolName);
    }

    return json(res, 400, {
      error: { message: 'mock could not identify the request kind' },
    });
  });
}).listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`model mock listening on ${PORT}\n`);
});
