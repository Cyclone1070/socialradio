/**
 * Tier 1 mock for the voice service.
 *
 * It stands exactly where the real service stands - behind VOICE_SERVICE_URL - so
 * the app's own HTTP client, its duration handling and its storage write all stay
 * real, while the audio itself is pregenerated and no turn reaches the speech
 * engine. The length it reports was measured by ffprobe when the audio was
 * recorded, so the docker suite can still hold the stored segment to the audio.
 */
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type VoiceAssignment =
  | { kind: 'fixed'; voiceId: string }
  | { kind: 'rotating'; pool: string[] };
const VOICE_CATALOG = JSON.parse(
  readFileSync(join(process.env.VOICE_CATALOG_DIR ?? '/catalog', 'voice-catalog.json'), 'utf8'),
) as {
  version: string;
  assignments: Record<string, VoiceAssignment>;
};

const PORT = Number(process.env.STUB_PORT ?? 4012);
const DIR = process.env.FIXTURES_DIR ?? '/fixtures';

const track = readFileSync(join(DIR, 'track.mp3'));
const meta = JSON.parse(readFileSync(join(DIR, 'track.json'), 'utf8')) as {
  seconds: number;
};

const SCRIPT_FIELDS = new Set([
  'slotId',
  'kind',
  'storyIds',
  'turns',
  'outline',
]);

const TURN_STYLES = new Set([
  'warm',
  'cheerful',
  'excited',
  'sad',
  'frightened',
  'calm',
  'serious',
  'wry',
  'tender',
  'whispering',
  'dramatic',
  'documentary',
]);

const TURN_PACES = new Set(['slow', 'fast']);

const VOCAL_TAGS = new Set([
  '<laugh>',
  '<chuckle>',
  '<giggle>',
  '<snicker>',
  '<sigh>',
  '<gasp>',
  '<breath>',
  '<heavy breath>',
  '<exhales>',
  '<phew>',
  '<short pause>',
  '<long pause>',
  '<cough>',
  '<throat-clearing>',
  '<sneeze>',
  '<yawn>',
  '<sob>',
  '<cry>',
  '<whimper>',
  '<groan>',
  '<tsk>',
  '<shout>',
]);

interface TurnDelivery {
  style: string;
  pace?: string;
}

interface Turn {
  speaker: string;
  text: string;
  delivery: TurnDelivery;
}

interface ScriptBody {
  slotId: string;
  kind: 'call_in' | 'news_roundup';
  storyIds: string[];
  turns: Turn[];
  outline?: string | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

const isDelivery = (value: unknown): value is TurnDelivery => {
  if (!isRecord(value)) return false;
  if (Object.keys(value).some((key) => key !== 'style' && key !== 'pace')) {
    return false;
  }
  if (typeof value.style !== 'string' || !TURN_STYLES.has(value.style)) {
    return false;
  }
  return (
    value.pace === undefined ||
    (typeof value.pace === 'string' && TURN_PACES.has(value.pace))
  );
};

/** The script schema the real voice service enforces, without its engine call. */
const isScript = (value: unknown): value is ScriptBody => {
  if (!isRecord(value)) return false;
  if (Object.keys(value).some((key) => !SCRIPT_FIELDS.has(key))) return false;
  if (!nonEmptyString(value.slotId)) return false;
  if (value.kind !== 'call_in' && value.kind !== 'news_roundup') return false;
  if (
    !Array.isArray(value.storyIds) ||
    !value.storyIds.every((id) => nonEmptyString(id))
  ) {
    return false;
  }
  if (
    value.outline !== undefined &&
    value.outline !== null &&
    typeof value.outline !== 'string'
  ) {
    return false;
  }
  if (
    !Array.isArray(value.turns) ||
    !value.turns.every(
      (turn) =>
        isRecord(turn) &&
        Object.keys(turn).every((key) =>
          ['speaker', 'text', 'delivery'].includes(key),
        ) &&
        nonEmptyString(turn.speaker) &&
        typeof turn.text === 'string' &&
        isDelivery(turn.delivery),
    )
  ) {
    return false;
  }
  return true;
};

/** What a voice could say: the same rule the real service applies. */
const speakable = (turns: Turn[]): boolean =>
  turns.some(
    (turn) =>
      turn.text
        .replace(/<[^<>\r\n]*>/g, (raw) => (VOCAL_TAGS.has(raw) ? '' : raw))
        .replace(/\[.*?\]|\(.*?\)/g, '')
        .trim().length > 0,
  );

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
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


interface RotationHintBody {
  speaker: string;
  afterVoiceId: string | null;
  afterVoiceCatalogVersion: string | null;
}

interface SynthesisRequest {
  script: ScriptBody;
  channelId: string;
  rotationHints: RotationHintBody[];
  deadlineAtEpochMs: number;
}

const isRotationHint = (value: unknown): value is RotationHintBody => {
  if (!isRecord(value)) return false;
  return (
    Object.keys(value).every((key) =>
      ['speaker', 'afterVoiceId', 'afterVoiceCatalogVersion'].includes(key),
    ) &&
    nonEmptyString(value.speaker) &&
    (value.afterVoiceId === null || nonEmptyString(value.afterVoiceId)) &&
    (value.afterVoiceCatalogVersion === null ||
      nonEmptyString(value.afterVoiceCatalogVersion))
  );
};

const isSynthesisRequest = (value: unknown): value is SynthesisRequest => {
  if (!isRecord(value)) return false;
  if (
    Object.keys(value).some(
      (key) => !['script', 'channelId', 'rotationHints', 'deadlineAtEpochMs'].includes(key),
    )
  ) {
    return false;
  }
  return (
    isScript(value.script) &&
    nonEmptyString(value.channelId) &&
    Array.isArray(value.rotationHints) &&
    value.rotationHints.every(isRotationHint) &&
    typeof value.deadlineAtEpochMs === 'number' &&
    Number.isFinite(value.deadlineAtEpochMs) &&
    value.deadlineAtEpochMs > 0
  );
};

function castFor(script: ScriptBody, hints: RotationHintBody[]) {
  const assignments = [];
  const seen = new Set<string>();
  for (const turn of script.turns) {
    if (seen.has(turn.speaker)) continue;
    seen.add(turn.speaker);
    const assignment = VOICE_CATALOG.assignments[turn.speaker];
    if (!assignment) continue;
    if (assignment.kind === 'fixed') {
      assignments.push({ speaker: turn.speaker, voiceId: assignment.voiceId, rotating: false });
      continue;
    }
    const hint = hints.find((entry) => entry.speaker === turn.speaker);
    let index = 0;
    if (hint?.afterVoiceId) {
      const previous = assignment.pool.indexOf(hint.afterVoiceId);
      if (previous >= 0) index = (previous + 1) % assignment.pool.length;
    }
    assignments.push({ speaker: turn.speaker, voiceId: assignment.pool[index], rotating: true });
  }
  return { voiceCatalogVersion: VOICE_CATALOG.version, assignments };
}

createServer(async (req, res) => {
  const url = req.url ?? '';

  if (req.method === 'GET' && url.startsWith('/health')) {
    return json(res, 200, { status: 'ok' });
  }

  if (req.method !== 'POST' || !url.startsWith('/synthesize')) {
    return json(res, 404, { error: `no mock route for ${url}` });
  }

  const token = process.env.VOICE_SERVICE_TOKEN ?? '';
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    return json(res, 401, { error: 'unauthorized' });
  }

  const body = await readBody(req);
  if (!isSynthesisRequest(body)) {
    return json(res, 400, { error: 'body is not a voice synthesis request' });
  }
  if (!speakable(body.script.turns)) {
    return json(res, 400, { error: 'script has no turns to speak' });
  }

  const voiceCast = castFor(body.script, body.rotationHints);
  const headers: Record<string, string | number> = {
    'content-type': 'audio/mpeg',
    'content-length': track.length,
    'x-duration-seconds': String(meta.seconds),
    'x-voice-cast': JSON.stringify(voiceCast),
  };
  res.writeHead(200, headers);
  res.end(track);
}).listen(PORT, '0.0.0.0', () => {
  process.stdout.write(
    `voice mock listening on ${PORT} with ${track.length} bytes\n`,
  );
});
