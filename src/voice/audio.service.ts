import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { StorageService } from '../infrastructure/storage/storage.service';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import { VoiceContract } from './voice.contract';
import { Script } from '../script/types/script.types';
import {
  TalkData,
  VoiceCast,
  VoiceSynthesisContext,
  VoiceSynthesisRequest,
} from './types/audio.types';

const voiceCastSchema = z
  .object({
    voiceCatalogVersion: z.string().min(1),
    assignments: z.array(
      z
        .object({
          speaker: z.string().min(1),
          voiceId: z.string().min(1),
          rotating: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();

function parseVoiceCast(response: Response): VoiceCast {
  const header = response.headers.get('x-voice-cast');
  if (!header) throw new Error('voice service did not return a voice cast');
  let parsed: unknown;
  try {
    parsed = JSON.parse(header) as unknown;
  } catch {
    throw new Error('voice service returned an unreadable voice cast');
  }
  const result = voiceCastSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `voice service returned an invalid voice cast: ${result.error.message}`,
    );
  }
  return result.data;
}

/**
 * The app's side of the voice boundary: send the script plus its channel and
 * rotation context, store the audio that comes back, and keep the cast report.
 * Voice definitions, voice choice, seeding and audio assembly stay inside the
 * voice service; this slice carries the channel-owned rotation state verbatim.
 */
@Injectable()
export class AudioService implements VoiceContract {
  private readonly logger = createServiceLogger(AudioService.name);
  private readonly voiceServiceToken: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly storageService: StorageService,
  ) {
    this.voiceServiceToken = (
      this.configService.get<string>('VOICE_SERVICE_TOKEN') ?? ''
    ).trim();
    if (!this.voiceServiceToken) {
      throw new Error('VOICE_SERVICE_TOKEN is required');
    }
  }

  async synthesizeScript(
    script: Script,
    outputPath: string,
    context: VoiceSynthesisContext,
  ): Promise<TalkData> {
    const baseUrl = this.configService.get<string>('VOICE_SERVICE_URL');
    if (!baseUrl) {
      throw new Error('VOICE_SERVICE_URL is not configured');
    }
    const remainingMs = context.deadlineAtEpochMs - Date.now();
    if (remainingMs <= 0) {
      throw new Error('voice synthesis deadline has already passed');
    }

    const startMs = Date.now();
    const body: VoiceSynthesisRequest = {
      script,
      channelId: context.channelId,
      rotationHints: context.rotationHints,
      deadlineAtEpochMs: context.deadlineAtEpochMs,
    };
    const response = await fetch(`${baseUrl}/synthesize`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.voiceServiceToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(remainingMs),
    });

    if (!response.ok) {
      throw new Error(
        `voice service answered ${response.status} for a ${script.turns.length}-turn script`,
      );
    }

    const reported = response.headers.get('x-duration-seconds');
    const durationSeconds = Number(reported);
    // The queue advances its playhead by this number, so a missing or unreadable
    // one is refused here rather than stored as NaN against a real track.
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      throw new Error(
        `voice service reported an unusable duration: ${reported}`,
      );
    }

    const voiceCast = parseVoiceCast(response);
    const audio = Buffer.from(await response.arrayBuffer());
    await this.storageService.write({ key: outputPath, content: audio });

    this.logger.info(
      {
        storyIds: script.storyIds,
        turns: script.turns.length,
        bytes: audio.length,
        durationSeconds,
        voiceCatalogVersion: voiceCast.voiceCatalogVersion,
        outKey: outputPath,
        ms: Date.now() - startMs,
      },
      'Voice track received from the voice service',
    );

    return {
      filePath: outputPath,
      durationSeconds,
      storyIds: script.storyIds,
      voiceCast,
    };
  }
}
