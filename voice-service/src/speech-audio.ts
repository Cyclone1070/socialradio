import { spawn } from 'node:child_process';

export const CANONICAL_SPEECH_SAMPLE_RATE = 24000;
export const CANONICAL_SPEECH_CHANNELS = 1;

export interface ParsedSpeechWav {
  pcm: Buffer;
  sampleCount: number;
}

function asBuffer(audio: Uint8Array): Buffer {
  return Buffer.isBuffer(audio) ? audio : Buffer.from(audio);
}

/**
 * Read only the one canonical audio shape the renderer port promises: 24 kHz,
 * mono, PCM16 WAV. Unknown formats are refused rather than guessed at.
 */
export function parseSpeechWav(audio: Uint8Array): ParsedSpeechWav {
  const buffer = asBuffer(audio);
  if (buffer.length < 12) throw new Error('speech clip is not a WAV file');
  if (
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    throw new Error('speech clip is not a RIFF/WAVE file');
  }

  let format: {
    audioFormat: number;
    channels: number;
    sampleRate: number;
    bitsPerSample: number;
  } | null = null;
  let data: Buffer | null = null;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    offset += 8;
    if (offset + chunkSize > buffer.length) {
      throw new Error('speech clip has a truncated WAV chunk');
    }
    if (chunkId === 'fmt ') {
      if (chunkSize < 16) throw new Error('speech clip has a short fmt chunk');
      format = {
        audioFormat: buffer.readUInt16LE(offset),
        channels: buffer.readUInt16LE(offset + 2),
        sampleRate: buffer.readUInt32LE(offset + 4),
        bitsPerSample: buffer.readUInt16LE(offset + 14),
      };
    } else if (chunkId === 'data') {
      data = buffer.subarray(offset, offset + chunkSize);
    }
    offset += chunkSize + (chunkSize % 2);
  }

  if (!format) throw new Error('speech clip has no fmt chunk');
  if (!data) throw new Error('speech clip has no data chunk');
  if (format.audioFormat !== 1) throw new Error('speech clip is not PCM WAV');
  if (format.channels !== CANONICAL_SPEECH_CHANNELS)
    throw new Error('speech clip must be mono');
  if (format.sampleRate !== CANONICAL_SPEECH_SAMPLE_RATE)
    throw new Error(`speech clip must be ${CANONICAL_SPEECH_SAMPLE_RATE} Hz`);
  if (format.bitsPerSample !== 16)
    throw new Error('speech clip must be 16-bit PCM');
  if (data.length === 0 || data.length % 2 !== 0)
    throw new Error('speech clip has no complete PCM samples');

  return { pcm: Buffer.from(data), sampleCount: data.length / 2 };
}

/** Wrap canonical PCM16 samples in a 24 kHz mono WAV container. */
export function canonicalSpeechWav(pcm: Buffer): Buffer {
  if (pcm.length === 0 || pcm.length % 2 !== 0) {
    throw new Error('canonical WAV needs non-empty PCM16 samples');
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(CANONICAL_SPEECH_CHANNELS, 22);
  header.writeUInt32LE(CANONICAL_SPEECH_SAMPLE_RATE, 24);
  header.writeUInt32LE(CANONICAL_SPEECH_SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/** Concatenate validated clips in the order the caller supplies. */
export function concatSpeechClips(clips: readonly Uint8Array[]): Buffer {
  const pcm = clips.map((clip) => parseSpeechWav(clip).pcm);
  return Buffer.concat(pcm);
}

/**
 * Encode one track for the app. The provider boundary ends in WAV; the
 * app-facing MP3 and its measured length stay voice-service's business.
 */
function runFfmpeg(args: readonly string[], input: Buffer): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const child = spawn('ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error) => fail(error));
    child.stdin.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') fail(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        fail(new Error(`ffmpeg failed (${code}): ${stderr.slice(-2000)}`));
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    child.stdin.end(input);
  });
}

export async function decodeMp3ToSpeechWav(audio: Uint8Array): Promise<Buffer> {
  const pcm = await runFfmpeg(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'mp3',
      '-i',
      'pipe:0',
      '-ac',
      String(CANONICAL_SPEECH_CHANNELS),
      '-ar',
      String(CANONICAL_SPEECH_SAMPLE_RATE),
      '-f',
      's16le',
      'pipe:1',
    ],
    Buffer.from(audio),
  );
  return canonicalSpeechWav(pcm);
}

export function encodeSpeechMp3(pcm: Buffer): Promise<Buffer> {
  if (pcm.length === 0 || pcm.length % 2 !== 0) {
    return Promise.reject(new Error('cannot encode empty PCM into MP3'));
  }
  return runFfmpeg(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      's16le',
      '-ar',
      String(CANONICAL_SPEECH_SAMPLE_RATE),
      '-ac',
      String(CANONICAL_SPEECH_CHANNELS),
      '-i',
      'pipe:0',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '48k',
      '-f',
      'mp3',
      'pipe:1',
    ],
    pcm,
  );
}
