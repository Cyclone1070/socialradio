import type { LanguageModel } from 'ai';
import { LlmProviderRegistry, type LlmProvider } from './llm-provider';

const provider = (id: string): LlmProvider => ({
  id,
  createLanguageModel: jest.fn(() => ({}) as LanguageModel),
  supportsVision: jest.fn(() => false),
});

describe('LlmProviderRegistry', () => {
  it('resolves a registered provider by normalized id', () => {
    const deepseek = provider('deepseek');
    const alternate = provider('alternate');
    const registry = new LlmProviderRegistry([deepseek, alternate]);

    expect(registry.get(' ALTERNATE ')).toBe(alternate);
    expect(registry.ids()).toEqual(['deepseek', 'alternate']);
  });

  it('rejects duplicate and empty provider ids', () => {
    expect(
      () => new LlmProviderRegistry([provider('x'), provider(' X ')]),
    ).toThrow('Duplicate LLM provider id "x"');
    expect(() => new LlmProviderRegistry([provider(' ')])).toThrow(
      'LLM provider id must not be empty',
    );
  });

  it('names the registered providers when a configured id is unknown', () => {
    const registry = new LlmProviderRegistry([
      provider('deepseek'),
      provider('alternate'),
    ]);

    expect(() => registry.get('missing')).toThrow(
      'Unknown LLM provider "missing" (registered: deepseek, alternate)',
    );
  });
});
