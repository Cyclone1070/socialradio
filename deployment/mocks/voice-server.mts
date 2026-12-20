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

const PORT = Number(process.env.STUB_PORT ?? 4012);
const DIR = process.env.FIXTURES_DIR ?? '/fixtures';

const track = readFileSync(join(DIR, 'track.mp3'));
const meta = JSON.parse(readFileSync(join(DIR, 'track.json'), 'utf8')) as {
  seconds: number;
};

/** Deterministic placeholder cast, matching the approved caller pool in voice-service. */
const CALLER_VOICE = 'sofia';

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

createServer(async (req, res) => {
  const url = req.url ?? '';

  if (req.method === 'GET' && url.startsWith('/health')) {
    return json(res, 200, { status: 'ok' });
  }

  if (req.method !== 'POST' || !url.startsWith('/synthesize')) {
    return json(res, 404, { error: `no mock route for ${url}` });
  }

  const body = await readBody(req);
  if (!isScript(body)) {
    return json(res, 400, { error: 'body is not a script' });
  }
  if (!speakable(body.turns)) {
    return json(res, 400, { error: 'script has no turns to speak' });
  }

  const speakers = new Set(body.turns.map((turn) => turn.speaker));
  const headers: Record<string, string | number> = {
    'content-type': 'audio/mpeg',
    'content-length': track.length,
    'x-duration-seconds': String(meta.seconds),
  };
  if (speakers.has('Caller')) {
    headers['x-caller-voice-ids'] = CALLER_VOICE;
  }
  res.writeHead(200, headers);
  res.end(track);
}).listen(PORT, '0.0.0.0', () => {
  process.stdout.write(
    `voice mock listening on ${PORT} with ${track.length} bytes\n`,
  );
});
