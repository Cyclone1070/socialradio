import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { z } from 'zod';
import {
  NothingToSpeakError,
  Script,
  TURN_PACES,
  TURN_STYLES,
  Track,
} from './types';
import type { VoiceRotationHint } from './speech-renderer';
import { SpeechRenderError } from './speech-renderer';

const deliverySchema = z
  .object({
    style: z.enum(TURN_STYLES),
    pace: z.enum(TURN_PACES).optional(),
  })
  .strict();

const turnSchema = z
  .object({
    speaker: z.string().min(1),
    text: z.string(),
    delivery: deliverySchema,
  })
  .strict();

const scriptSchema = z
  .object({
    slotId: z.string().min(1),
    kind: z.enum(['call_in', 'news_roundup']),
    storyIds: z.array(z.string().min(1)),
    turns: z.array(turnSchema),
    outline: z.string().nullable().optional(),
  })
  .strict();

const rotationHintSchema = z
  .object({
    speaker: z.string().min(1),
    afterVoiceId: z.string().min(1).nullable(),
    afterVoiceCatalogVersion: z.string().min(1).nullable(),
  })
  .strict()
  .refine(
    (hint) =>
      (hint.afterVoiceId === null) === (hint.afterVoiceCatalogVersion === null),
    'a rotation hint needs both predecessor fields or neither',
  );

const synthesisRequestSchema = z
  .object({
    script: scriptSchema,
    channelId: z.string().min(1),
    rotationHints: z.array(rotationHintSchema).max(32),
    deadlineAtEpochMs: z.number().int().positive(),
  })
  .strict();

export interface SynthesizeRequestContext {
  channelId: string;
  rotationHints: VoiceRotationHint[];
  deadlineAtEpochMs: number;
}

/**
 * HTTP surface of the voice service: one endpoint, the script plus channel
 * context in and the audio plus typed cast out. The script stays the writer's
 * strict document; channel and rotation fields live in this envelope.
 */
export function createApp(
  synthesize: (
    script: Script,
    context: SynthesizeRequestContext,
  ) => Promise<Track>,
  logger: pino.Logger = pino(),
  token: string = process.env.VOICE_SERVICE_TOKEN ?? '',
): express.Express {
  if (!token.trim()) {
    throw new Error('VOICE_SERVICE_TOKEN is required');
  }
  const expected = createHash('sha256').update(token).digest();
  const app = express();
  app.use(
    pinoHttp({
      logger,
      redact: ['req.headers.authorization'],
    }),
  );

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.post(
    '/synthesize',
    (req, res, next) => {
      const header = req.headers.authorization ?? '';
      const actual = createHash('sha256')
        .update(header.startsWith('Bearer ') ? header.slice(7) : '')
        .digest();
      if (!timingSafeEqual(expected, actual)) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      next();
    },
    express.json({ limit: '2mb' }),
    (req, res) => {
      const parsed = synthesisRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(400)
          .json({ error: 'body is not a voice synthesis request' });
        return;
      }

      const context: SynthesizeRequestContext = {
        channelId: parsed.data.channelId,
        rotationHints: parsed.data.rotationHints,
        deadlineAtEpochMs: parsed.data.deadlineAtEpochMs,
      };
      synthesize(parsed.data.script, context)
        .then((track) => {
          const headers: Record<string, string | number> = {
            'content-type': 'audio/mpeg',
            'content-length': track.audio.length,
            'x-duration-seconds': String(track.seconds),
            'x-voice-cast': JSON.stringify(track.voiceCast),
          };
          res.writeHead(200, headers);
          res.end(track.audio);
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          if (err instanceof NothingToSpeakError) {
            res.status(400).json({ error: message });
            return;
          }
          if (err instanceof SpeechRenderError && /deadline/i.test(message)) {
            res.status(504).json({
              error: 'speech render deadline exceeded',
              code: 'render_deadline_exceeded',
            });
            return;
          }
          // The engine failed, which is this service's problem, not the caller's.
          logger.error({ err: message }, 'synthesis failed');
          res.status(500).json({ error: message });
        });
    },
  );

  return app;
}
