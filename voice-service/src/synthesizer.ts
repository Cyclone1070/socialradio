import type { Logger } from 'pino';
import { measureMp3Seconds } from './mp3';
import {
  concatSpeechClips,
  encodeSpeechMp3,
  parseSpeechWav,
} from './speech-audio';
import { buildSpeechJob, chunkSpeechJob } from './speech-plan';
import {
  SpeechRenderError,
  type RenderedClip,
  type SpeechRenderJob,
  type SpeechRenderResult,
  type SpeechRenderer,
  type VoiceCast,
  type VoiceRotationHint,
} from './speech-renderer';
import { loadVoiceCatalog, type VoiceCatalogSnapshot } from './voice-catalog';
import { cleanSpokenText, createVoiceCaster, type VoiceCaster } from './voices';
import type { Script, Track } from './types';

const RETRY_BASE_MS = 250;
const RETRY_CAP_MS = 5_000;

export interface SynthesizeOptions {
  catalog?: VoiceCatalogSnapshot;
  /** Stateless catalogue resolver; supplied by tests and by the HTTP server. */
  caster?: VoiceCaster;
  /** Committed predecessors for rotating speakers, read from channel state. */
  rotationHints?: readonly VoiceRotationHint[];
  /** Absolute Unix-ms deadline for the complete synthesis (all chunks). */
  deadlineAtEpochMs?: number;
  /** Job summaries are info; the complete text-bearing job is debug only. */
  logger?: { info: Logger['info']; debug?: Logger['debug'] };
  /** Attempts for one immutable job; only transient renderer failures retry. */
  renderAttempts?: number;
}

/**
 * Validate one render result before touching audio: exact turn-id set, no
 * duplicates/extras, canonical 24 kHz mono PCM16 WAV, and positive total
 * samples. Returned clips follow job order.
 */
export function validateSpeechRenderResult(
  job: SpeechRenderJob,
  rendererId: string,
  result: SpeechRenderResult,
): RenderedClip[] {
  if (result.jobId !== job.jobId) {
    throw new SpeechRenderError(
      `Renderer returned job "${result.jobId}" for "${job.jobId}"`,
      false,
    );
  }
  if (result.rendererId !== rendererId) {
    throw new SpeechRenderError(
      `Renderer "${rendererId}" reported "${result.rendererId}"`,
      false,
    );
  }

  const expected = new Set(job.turns.map((turn) => turn.turnId));
  const byTurn = new Map<string, RenderedClip>();
  let totalSamples = 0;
  for (const clip of result.clips) {
    if (!expected.has(clip.turnId)) {
      throw new SpeechRenderError(
        `Renderer returned extra clip "${clip.turnId}"`,
        false,
      );
    }
    if (byTurn.has(clip.turnId)) {
      throw new SpeechRenderError(
        `Renderer returned duplicate clip "${clip.turnId}"`,
        false,
      );
    }
    if (clip.sampleRate !== 24000 || clip.channels !== 1) {
      throw new SpeechRenderError(
        `Clip "${clip.turnId}" is not canonical 24 kHz mono`,
        false,
      );
    }
    const parsed = parseSpeechWav(clip.audio);
    totalSamples += parsed.sampleCount;
    byTurn.set(clip.turnId, clip);
  }
  if (byTurn.size !== expected.size) {
    const missing = [...expected].filter((turnId) => !byTurn.has(turnId));
    throw new SpeechRenderError(
      `Renderer omitted clips: ${missing.join(', ')}`,
      false,
    );
  }
  if (totalSamples === 0) {
    throw new SpeechRenderError('Renderer returned no speech samples', false);
  }
  return job.turns.map((turn) => byTurn.get(turn.turnId) as RenderedClip);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(error: SpeechRenderError, attempt: number): number {
  if (error.retryAfterMs !== undefined) {
    return Math.min(Math.max(error.retryAfterMs, 0), RETRY_CAP_MS);
  }
  const cap = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** (attempt - 1));
  return Math.ceil(Math.random() * cap);
}

async function renderWithRetry(
  renderer: SpeechRenderer,
  job: SpeechRenderJob,
  attempts: number,
  deadlineAtEpochMs?: number,
): Promise<SpeechRenderResult> {
  let attempt = 0;
  while (true) {
    if (deadlineAtEpochMs !== undefined && Date.now() >= deadlineAtEpochMs) {
      throw new SpeechRenderError('speech render deadline exceeded', false);
    }
    attempt += 1;
    try {
      return await renderer.render(job);
    } catch (error) {
      const retryable = error instanceof SpeechRenderError && error.retryable;
      if (!retryable || attempt >= attempts) throw error;
      const delay = retryDelayMs(error, attempt);
      if (
        deadlineAtEpochMs !== undefined &&
        Date.now() + delay >= deadlineAtEpochMs
      ) {
        throw error;
      }
      await sleep(delay);
    }
  }
}

/**
 * One script -> resolved cast -> chunked immutable jobs -> one MP3 track.
 * The cast is returned to the app; this service mutates no rotation state.
 */
export async function synthesizeTrack(
  script: Script,
  renderer: SpeechRenderer,
  options: SynthesizeOptions = {},
): Promise<Track> {
  const catalog = options.catalog ?? loadVoiceCatalog();
  const caster = options.caster ?? createVoiceCaster(catalog);
  const spokenTurns = script.turns.filter(
    (turn) => cleanSpokenText(turn.text).length > 0,
  );
  const casting = caster.cast(spokenTurns, options.rotationHints ?? []);
  const startedAt = Date.now();

  const baseJob = buildSpeechJob(script, catalog, casting);
  const deadlineAtEpochMs = options.deadlineAtEpochMs;
  if (deadlineAtEpochMs !== undefined) {
    baseJob.deadlineAtEpochMs = deadlineAtEpochMs;
  }
  const jobs = chunkSpeechJob(baseJob);
  options.logger?.info(
    {
      jobId: baseJob.jobId,
      voiceCatalogVersion: baseJob.voiceCatalogVersion,
      turnCount: baseJob.turns.length,
      chunkCount: jobs.length,
      derivedTurnCount: baseJob.turns.filter(
        (turn) => turn.voice.kind === 'derived',
      ).length,
    },
    'Speech render job',
  );
  options.logger?.debug?.({ job: baseJob }, 'Speech render job body');

  const clips: RenderedClip[] = [];
  for (const job of jobs) {
    const result = await renderWithRetry(
      renderer,
      job,
      options.renderAttempts ?? 2,
      deadlineAtEpochMs,
    );
    clips.push(...validateSpeechRenderResult(job, renderer.id, result));
  }
  if (deadlineAtEpochMs !== undefined && Date.now() >= deadlineAtEpochMs) {
    throw new SpeechRenderError('speech render deadline exceeded', false);
  }

  const pcm = concatSpeechClips(clips.map((clip) => clip.audio));
  const audio = await encodeSpeechMp3(pcm);
  const seconds = measureMp3Seconds(audio);
  const voiceCast: VoiceCast = {
    voiceCatalogVersion: casting.voiceCatalogVersion,
    assignments: casting.assignments,
  };

  options.logger?.info(
    {
      jobId: baseJob.jobId,
      audioSeconds: seconds,
      bytes: audio.length,
      ms: Date.now() - startedAt,
      voiceCatalogVersion: voiceCast.voiceCatalogVersion,
    },
    'Speech render complete',
  );
  return { audio, seconds, voiceCast };
}
