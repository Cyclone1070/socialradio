import { createHash } from 'node:crypto';
import type { VoiceCasting } from './voices';
import type { VoiceCatalogSnapshot } from './voice-catalog';
import { voiceProfileFor } from './voice-catalog';
import {
  SPEECH_OUTPUT_FORMAT,
  type RenderVoice,
  type SpeechRenderJob,
  type SpeechTurnPlan,
} from './speech-renderer';
import {
  NothingToSpeakError,
  type Script,
  type ScriptKind,
  type TurnDelivery,
} from './types';
import { cleanSpokenText } from './voices';

export interface TurnSeedInput {
  kind: ScriptKind;
  slotId: string;
  turnIndex: number;
  speaker: string;
  text: string;
  delivery: TurnDelivery;
}

/**
 * Upper bound on text in one render request. A 15-minute script can exceed one
 * client/worker deadline, so we split only at turn boundaries; seeds and turn
 * ids stay those of the complete script.
 */
export const DEFAULT_RENDER_CHUNK_CHARS = 4000;

/**
 * Deterministic 31-bit seed for one turn: SHA-256 over the accepted script
 * content (kind, slot, speaker, delivery, text) and the turn's original
 * position. A retry of the same script reads the same; different positions do
 * not. The voice service owns the seed; no writer field feeds it.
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
 * Turn an accepted script into the single fully-resolved job the renderer sees.
 * Planning is pure: casting has already chosen a VoiceId and this finds its
 * recipe. It never gives the worker a speaker name, story id or channel.
 */
export function buildSpeechJob(
  script: Script,
  catalog: VoiceCatalogSnapshot,
  casting: VoiceCasting,
): SpeechRenderJob {
  const turns: SpeechTurnPlan[] = [];
  for (const [turnIndex, turn] of script.turns.entries()) {
    if (cleanSpokenText(turn.text).length === 0) continue;
    const voice: RenderVoice = voiceProfileFor(
      catalog,
      casting.voiceFor(turn.speaker),
    ).recipe;
    turns.push({
      turnId: `turn-${turnIndex}`,
      text: turn.text,
      language: 'en',
      delivery:
        turn.delivery.pace === undefined
          ? { style: turn.delivery.style }
          : { style: turn.delivery.style, pace: turn.delivery.pace },
      seed: seedForTurn({
        kind: script.kind,
        slotId: script.slotId,
        turnIndex,
        speaker: turn.speaker,
        text: turn.text,
        delivery: turn.delivery,
      }),
      voice,
    });
  }

  if (turns.length === 0) {
    throw new NothingToSpeakError('script has no turns to speak');
  }

  return {
    protocolVersion: 1,
    jobId: createHash('sha256')
      .update(JSON.stringify([catalog.version, turns]))
      .digest('hex'),
    voiceCatalogVersion: catalog.version,
    turns,
    output: { ...SPEECH_OUTPUT_FORMAT },
  };
}

/** Split a job into deterministic turn-boundary chunks; small jobs stay intact. */
export function chunkSpeechJob(
  job: SpeechRenderJob,
  maxChars = DEFAULT_RENDER_CHUNK_CHARS,
): SpeechRenderJob[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new Error('render chunk size must be a positive integer');
  }
  const totalChars = job.turns.reduce((sum, turn) => sum + turn.text.length, 0);
  if (totalChars <= maxChars) return [job];

  const groups: (readonly SpeechTurnPlan[])[] = [];
  let current: SpeechTurnPlan[] = [];
  let currentChars = 0;
  for (const turn of job.turns) {
    if (current.length > 0 && currentChars + turn.text.length > maxChars) {
      groups.push(current);
      current = [];
      currentChars = 0;
    }
    current.push(turn);
    currentChars += turn.text.length;
  }
  if (current.length > 0) groups.push(current);

  return groups.map((turns, index) => ({
    ...job,
    jobId: createHash('sha256')
      .update(
        JSON.stringify([job.jobId, index, turns.map((turn) => turn.turnId)]),
      )
      .digest('hex'),
    turns,
  }));
}
