import {
  SpeechRenderError,
  SpeechRendererRegistry,
  type SpeechRenderer,
} from './speech-renderer';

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
