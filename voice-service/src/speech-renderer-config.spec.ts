import { HttpLibraOpenVoiceRenderer } from './providers/http-libra-openvoice.renderer';
import { MsEdgePlaceholderRenderer } from './providers/msedge-placeholder.renderer';
import { createSpeechRendererFromEnv } from './speech-renderer-config';

describe('createSpeechRendererFromEnv', () => {
  it('requires VOICE_RENDERER and an explicitly known id; there is no fallback', () => {
    expect(() => createSpeechRendererFromEnv({})).toThrow(
      /VOICE_RENDERER is required/,
    );
    expect(() =>
      createSpeechRendererFromEnv({ VOICE_RENDERER: 'msedge-tts' }),
    ).toThrow(/Unknown VOICE_RENDERER/);
  });

  it('selects the placeholder only when it is explicitly named for dev/test', () => {
    expect(
      createSpeechRendererFromEnv({ VOICE_RENDERER: 'msedge-placeholder' }),
    ).toBeInstanceOf(MsEdgePlaceholderRenderer);
  });

  it('builds the locked HTTP renderer from its URL and token', () => {
    const renderer = createSpeechRendererFromEnv({
      VOICE_RENDERER: 'LIBRA-OPENVOICE-V2',
      VOICE_RENDERER_URL: 'https://renderer.example.modal.run/',
      VOICE_RENDERER_TOKEN: 'token',
      VOICE_RENDERER_TIMEOUT_MS: '240000',
    });
    expect(renderer).toBeInstanceOf(HttpLibraOpenVoiceRenderer);
    expect(renderer.id).toBe('libra-openvoice-v2');
  });

  it('fails clear when URL, token or timeout is invalid for the HTTP renderer', () => {
    const base = {
      VOICE_RENDERER: 'libra-openvoice-v2',
      VOICE_RENDERER_URL: 'https://renderer.example.modal.run',
      VOICE_RENDERER_TOKEN: 'token',
    };
    expect(() =>
      createSpeechRendererFromEnv({ ...base, VOICE_RENDERER_URL: '' }),
    ).toThrow(/VOICE_RENDERER_URL is required/);
    expect(() =>
      createSpeechRendererFromEnv({ ...base, VOICE_RENDERER_TOKEN: '' }),
    ).toThrow(/VOICE_RENDERER_TOKEN is required/);
    expect(() =>
      createSpeechRendererFromEnv({ ...base, VOICE_RENDERER_TIMEOUT_MS: '0' }),
    ).toThrow(/must be a positive number/);
  });
});
