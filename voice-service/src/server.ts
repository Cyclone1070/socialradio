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
// One caster for the process so caller voices rotate across requests.
const caster = createVoiceCaster(catalog);

createApp(
  (script) => synthesizeTrack(script, renderer, { catalog, caster, logger }),
  logger,
).listen(port, () => {
  logger.info({ port, renderer: renderer.id }, 'voice-service listening');
});
