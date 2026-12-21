import {
  HttpLibraOpenVoiceRenderer,
  HTTP_LIBRA_OPENVOICE_RENDERER_ID,
} from './providers/http-libra-openvoice.renderer';
import { MsEdgePlaceholderRenderer } from './providers/msedge-placeholder.renderer';
import { SpeechRendererRegistry, type SpeechRenderer } from './speech-renderer';

export const PLACEHOLDER_RENDERER_ID = 'msedge-placeholder';
export const DEFAULT_RENDERER_TIMEOUT_MS = 180_000;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required for libra-openvoice-v2`);
  return value;
}

function timeoutFrom(env: NodeJS.ProcessEnv): number {
  const raw = env.VOICE_RENDERER_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_RENDERER_TIMEOUT_MS;
  const timeout = Number(raw);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error('VOICE_RENDERER_TIMEOUT_MS must be a positive number');
  }
  return timeout;
}

/**
 * Select exactly one renderer. Missing and unknown values fail at startup.
 * Neither production nor this selection path falls back to msedge; the
 * placeholder must be chosen explicitly for dev/test.
 */
export function createSpeechRendererFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SpeechRenderer {
  const id = env.VOICE_RENDERER?.trim().toLowerCase();
  if (!id) {
    throw new Error(
      `VOICE_RENDERER is required (choose ${HTTP_LIBRA_OPENVOICE_RENDERER_ID} or the dev/test placeholder ${PLACEHOLDER_RENDERER_ID})`,
    );
  }
  if (id === PLACEHOLDER_RENDERER_ID) {
    return new SpeechRendererRegistry([new MsEdgePlaceholderRenderer()]).get(
      id,
    );
  }
  if (id !== HTTP_LIBRA_OPENVOICE_RENDERER_ID) {
    throw new Error(
      `Unknown VOICE_RENDERER "${id}" (expected ${HTTP_LIBRA_OPENVOICE_RENDERER_ID} or ${PLACEHOLDER_RENDERER_ID})`,
    );
  }

  const renderer = new HttpLibraOpenVoiceRenderer({
    url: required(env, 'VOICE_RENDERER_URL'),
    token: required(env, 'VOICE_RENDERER_TOKEN'),
    timeoutMs: timeoutFrom(env),
  });
  return new SpeechRendererRegistry([renderer]).get(id);
}
