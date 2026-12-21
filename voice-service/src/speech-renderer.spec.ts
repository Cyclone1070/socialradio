import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HTTP_LIBRA_OPENVOICE_RENDERER_ID } from './providers/http-libra-openvoice.renderer';
import {
  BASE_VOICE_IDS,
  SPEECH_FX_CHAINS,
  SPEECH_OUTPUT_FORMAT,
  SpeechRenderError,
  SpeechRendererRegistry,
  type SpeechRenderer,
} from './speech-renderer';
import { TURN_PACES, TURN_STYLES } from './types';

const renderer = (id: string): SpeechRenderer => ({
  id,
  render: () => Promise.reject(new Error('not used')),
});

describe('SpeechRendererRegistry', () => {
  it('selects one explicitly named renderer and normalizes its id', () => {
    const registry = new SpeechRendererRegistry([
      renderer('msedge-placeholder'),
      renderer('libra-openvoice-v2'),
    ]);

    expect(registry.get(' Libra-OpenVoice-V2 ').id).toBe('libra-openvoice-v2');
    expect(registry.ids()).toEqual([
      'msedge-placeholder',
      'libra-openvoice-v2',
    ]);
  });

  it('rejects duplicate renderer ids', () => {
    expect(
      () => new SpeechRendererRegistry([renderer('same'), renderer(' SAME ')]),
    ).toThrow(/duplicate/i);
  });

  it('fails clearly for a missing or unknown renderer; it never falls back', () => {
    const registry = new SpeechRendererRegistry([
      renderer('libra-openvoice-v2'),
    ]);
    expect(() => registry.get('')).toThrow(/unknown speech renderer/i);
    expect(() => registry.get('msedge-placeholder')).toThrow(
      /unknown speech renderer/i,
    );
  });
});

describe('SpeechRenderError', () => {
  it('carries whether the identical job may be retried', () => {
    expect(new SpeechRenderError('timeout', true).retryable).toBe(true);
    expect(new SpeechRenderError('bad job', false).retryable).toBe(false);
  });
});

const contractFixture = JSON.parse(
  readFileSync(
    join(
      __dirname,
      '..',
      '..',
      'tts',
      'renderer',
      'fixtures',
      'speech-contract.v1.json',
    ),
    'utf8',
  ),
) as {
  protocolVersion: number;
  rendererId: string;
  language: string;
  baseVoiceIds: string[];
  turnStyles: string[];
  turnPaces: string[];
  fxChains: string[];
  output: Record<string, unknown>;
};

describe('the shared speech contract fixture', () => {
  it('matches every TypeScript enum and constant', () => {
    expect(contractFixture.protocolVersion).toBe(1);
    expect(contractFixture.rendererId).toBe(HTTP_LIBRA_OPENVOICE_RENDERER_ID);
    expect(contractFixture.language).toBe('en');
    expect(contractFixture.baseVoiceIds).toEqual([...BASE_VOICE_IDS]);
    expect(contractFixture.turnStyles).toEqual([...TURN_STYLES]);
    expect(contractFixture.turnPaces).toEqual([...TURN_PACES]);
    expect(contractFixture.fxChains).toEqual([...SPEECH_FX_CHAINS]);
    expect(contractFixture.output).toEqual(SPEECH_OUTPUT_FORMAT);
  });
});
