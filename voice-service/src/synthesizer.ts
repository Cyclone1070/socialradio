import type { Logger } from 'pino';
import { measureMp3Seconds } from './mp3';
import {
  concatSpeechClips,
  encodeSpeechMp3,
  parseSpeechWav,
} from './speech-audio';
import { buildSpeechJob } from './speech-plan';
import {
  SpeechRenderError,
  type RenderedClip,
  type SpeechRenderJob,
  type SpeechRenderResult,
  type SpeechRenderer,
} from './speech-renderer';
import { loadVoiceCatalog, type VoiceCatalogSnapshot } from './voice-catalog';
import { cleanSpokenText, createVoiceCaster, type VoiceCaster } from './voices';
import type { Script, Track } from './types';

export interface SynthesizeOptions {
  catalog?: VoiceCatalogSnapshot;
  /** Reuse one caster across requests so caller rotation advances. */
  caster?: VoiceCaster;
  /** Job summaries are info; the complete text-bearing job is debug only. */
  logger?: { info: Logger['info']; debug?: Logger['debug'] };
  /** Attempts for one immutable job; only transient renderer failures retry. */
  renderAttempts?: number;
}

/**
 * Validate the whole result before touching audio or rotation state: exact
 * turn-id set, no duplicates/extras, canonical 24 kHz mono PCM16 WAV, and
 * enough samples for a positive duration. Returned clips follow job order.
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

async function renderWithRetry(
  renderer: SpeechRenderer,
  job: SpeechRenderJob,
  attempts: number,
): Promise<SpeechRenderResult> {
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await renderer.render(job);
    } catch (error) {
      const retryable = error instanceof SpeechRenderError && error.retryable;
      if (!retryable || attempt >= attempts) throw error;
    }
  }
}

/**
 * One script -> one fully-resolved render job -> one MP3 track. Casting is
 * chosen before the call, but caller rotation is committed only after the
 * complete result has been validated, encoded and measured.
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
  const casting = caster.cast(spokenTurns);
  try {
    const startedAt = Date.now();
    const job = buildSpeechJob(script, catalog, casting);
    options.logger?.info(
      {
        jobId: job.jobId,
        voiceCatalogVersion: job.voiceCatalogVersion,
        turnCount: job.turns.length,
        derivedTurnCount: job.turns.filter(
          (turn) => turn.voice.kind === 'derived',
        ).length,
      },
      'Speech render job',
    );
    options.logger?.debug?.({ job }, 'Speech render job body');

    const result = await renderWithRetry(
      renderer,
      job,
      options.renderAttempts ?? 2,
    );
    const clips = validateSpeechRenderResult(job, renderer.id, result);
    const pcm = concatSpeechClips(clips.map((clip) => clip.audio));
    const audio = await encodeSpeechMp3(pcm);
    const seconds = measureMp3Seconds(audio);

    casting.commit();
    options.logger?.info(
      {
        jobId: job.jobId,
        audioSeconds: seconds,
        bytes: audio.length,
        ms: Date.now() - startedAt,
        callerVoiceIds: casting.callerVoiceIds,
      },
      'Speech render complete',
    );
    return {
      audio,
      seconds,
      ...(casting.callerVoiceIds.length > 0
        ? { callerVoiceIds: casting.callerVoiceIds }
        : {}),
    };
  } catch (error) {
    casting.abort();
    throw error;
  }
}
