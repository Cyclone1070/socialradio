import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { measureMp3Seconds } from './mp3';
import {
  LibraSpeechRequest,
  NothingToSpeakError,
  Script,
  ScriptKind,
  Track,
  TurnDelivery,
} from './types';
import {
  cleanSpokenText,
  createVoiceCaster,
  msedgeVoiceFor,
  VoiceCaster,
} from './voices';

export type TurnToAudio = (request: LibraSpeechRequest) => Promise<Buffer>;

export interface SynthesizeOptions {
  /** Reuse one caster across requests so caller rotation advances. */
  caster?: VoiceCaster;
  /** The complete per-turn request (including its seed) is logged here. */
  logger?: Pick<Logger, 'info'>;
}

/**
 * One turn through the placeholder engine. Retried because the endpoint drops
 * connections, which is a transport hiccup and not a reason to lose a whole
 * segment. The request is the complete Libra request; msedge may ignore its
 * style, pace and seed, and can only read text, so validated vocal tags are
 * removed here rather than in the request.
 */
export async function synthesizeTurnWithLibrary(
  request: LibraSpeechRequest,
  retries = 2,
): Promise<Buffer> {
  const text = cleanSpokenText(request.text);
  for (let attempt = 1; attempt <= retries + 1; attempt++) {
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(
        msedgeVoiceFor(request.voice),
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      );
      const { audioStream } = tts.toStream(text);
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        audioStream.on('data', (chunk: Buffer) => chunks.push(chunk));
        audioStream.on('end', () => resolve());
        audioStream.on('error', (err: Error) => reject(err));
      });
      return Buffer.concat(chunks);
    } catch (err) {
      if (attempt > retries) throw err;
      await new Promise((res) => setTimeout(res, 500 * attempt));
    }
  }
  throw new Error('TTS turn synthesis failed');
}

export interface TurnSeedInput {
  kind: ScriptKind;
  slotId: string;
  turnIndex: number;
  speaker: string;
  text: string;
  delivery: TurnDelivery;
}

/**
 * Deterministic 31-bit seed for one turn: SHA-256 over the accepted script
 * content (kind, slot, speaker, delivery, text) and the turn's original
 * position. A retry of the same script reads the same; different positions
 * do not. The voice service owns the seed; no writer field feeds it.
 */
export function seedForTurn(input: TurnSeedInput): number {
  const material = JSON.stringify([
    input.kind,
    input.slotId,
    input.turnIndex,
    input.speaker,
    input.delivery.style,
    input.delivery.pace ?? null,
    input.text,
  ]);
  return (
    createHash('sha256').update(material).digest().readUInt32BE(0) & 0x7fffffff
  );
}

/**
 * A whole script into one track: cast each speaker, build the complete per-turn
 * Libra request, speak the turns in order, then measure the audio that came out.
 * The request's text still carries validated vocal tags; the placeholder
 * synthesizer removes only those spans before it calls msedge.
 */
export async function synthesizeTrack(
  script: Script,
  turnToAudio: TurnToAudio = synthesizeTurnWithLibrary,
  options: SynthesizeOptions = {},
): Promise<Track> {
  const spoken = script.turns
    .map((turn, turnIndex) => ({
      turn,
      turnIndex,
      speakable: cleanSpokenText(turn.text).length > 0,
    }))
    .filter((entry) => entry.speakable);

  // Nothing to speak - no turns at all, or every turn was only a stage
  // direction. Answering with silence would put a zero-length segment in the
  // stream.
  if (spoken.length === 0) {
    throw new NothingToSpeakError('script has no turns to speak');
  }

  const caster = options.caster ?? createVoiceCaster();
  const casting = caster.cast(spoken.map((entry) => entry.turn));

  const chunks: Buffer[] = [];
  for (const { turn, turnIndex } of spoken) {
    const request: LibraSpeechRequest = {
      text: turn.text,
      voice: casting.voiceFor(turn.speaker),
      language: 'en',
      style: turn.delivery.style,
      ...(turn.delivery.pace !== undefined ? { pace: turn.delivery.pace } : {}),
      seed: seedForTurn({
        kind: script.kind,
        slotId: script.slotId,
        turnIndex,
        speaker: turn.speaker,
        text: turn.text,
        delivery: turn.delivery,
      }),
    };
    options.logger?.info({ request }, 'Libra speech request');
    chunks.push(await turnToAudio(request));
  }

  const audio = Buffer.concat(chunks);
  return {
    audio,
    seconds: measureMp3Seconds(audio),
    ...(casting.callerVoiceIds.length > 0
      ? { callerVoiceIds: casting.callerVoiceIds }
      : {}),
  };
}
