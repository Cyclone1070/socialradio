import pino from 'pino';
import { createApp } from './app';
import { createSpeechRendererFromEnv } from './speech-renderer-config';
import { synthesizeTrack } from './synthesizer';
import { loadVoiceCatalog } from './voice-catalog';
import { createVoiceCaster } from './voices';

const port = Number(process.env.PORT ?? 3002);

// LOG_LEVEL controls verbosity; LOG_PRETTY=1 switches to human-readable output
// for local development (JSON stays the default for containers).
const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  ...(process.env.LOG_PRETTY === '1'
    ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
    : {}),
});

const catalog = loadVoiceCatalog();
const renderer = createSpeechRendererFromEnv(process.env);
const voiceServiceToken = process.env.VOICE_SERVICE_TOKEN?.trim();
if (!voiceServiceToken) {
  throw new Error('VOICE_SERVICE_TOKEN is required');
}
// Stateless catalogue resolver. Channel rotation is read/persisted by the app.
const caster = createVoiceCaster(catalog);

createApp(
  (script, context) =>
    synthesizeTrack(script, renderer, {
      catalog,
      caster,
      logger,
      rotationHints: context.rotationHints,
      deadlineAtEpochMs: context.deadlineAtEpochMs,
    }),
  logger,
  voiceServiceToken,
).listen(port, () => {
  logger.info({ port, renderer: renderer.id }, 'voice-service listening');
});
