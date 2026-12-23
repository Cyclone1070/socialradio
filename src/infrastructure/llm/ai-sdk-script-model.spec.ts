import * as aiModule from 'ai';
import { z } from 'zod';
import type { ModelProviderLoader } from './model-provider-loader';
import { AiSdkScriptModel } from './ai-sdk-script-model';

jest.mock('ai', () => {
  const actualAi = jest.requireActual<typeof import('ai')>('ai');
  return {
    ...actualAi,
    generateText: jest.fn(),
    Output: {
      object: jest.fn(({ schema }: { schema: unknown }) => ({ schema })),
    },
  };
});

const schema = z.object({ ok: z.boolean() });
const mockGenerateText = aiModule.generateText as jest.Mock;

function candidate(providerId: string, vision = false) {
  return {
    role: 'writer' as const,
    kind: 'language' as const,
    providerId,
    modelId: 'model-' + providerId,
    model: { providerId },
    vision,
  };
}

function makeModel(candidates: ReturnType<typeof candidate>[]) {
  const loader = {
    candidatesFor: jest.fn(() => Promise.resolve(candidates)),
    supportsImages: jest.fn(
      (role: string) => candidates.some((c) => c.vision) && role === 'writer',
    ),
  } as unknown as ModelProviderLoader;
  return new AiSdkScriptModel(loader);
}

describe('AiSdkScriptModel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('generates structured output with the first route and maxRetries disabled', async () => {
    mockGenerateText.mockResolvedValue({
      output: { ok: true },
      usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 },
    });
    const model = makeModel([candidate('first')]);

    const result = await model.generateStructured({
      role: 'writer',
      systemPrompt: 'sys',
      prompt: 'user',
      schema,
    });

    expect(result).toEqual({
      value: { ok: true },
      usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 },
    });
    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { providerId: 'first' },
        system: 'sys',
        prompt: 'user',
        maxRetries: 0,
      }),
    );
    expect(aiModule.Output.object).toHaveBeenCalledWith({ schema });
  });

  it('falls over to the next route after a provider error', async () => {
    mockGenerateText
      .mockRejectedValueOnce(new Error('quota exhausted'))
      .mockResolvedValueOnce({ output: { ok: true }, usage: undefined });
    const model = makeModel([candidate('first'), candidate('second')]);

    await expect(
      model.generateStructured({
        role: 'writer',
        systemPrompt: 'sys',
        prompt: 'user',
        schema,
      }),
    ).resolves.toMatchObject({ value: { ok: true } });

    expect(mockGenerateText).toHaveBeenCalledTimes(2);
    expect(mockGenerateText).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: { providerId: 'second' } }),
    );
  });

  it('does not fail over after a schema-invalid output and reports a format error', async () => {
    const rejection = new aiModule.NoObjectGeneratedError({
      message: 'Response did not match the schema',
      text: '{"ok":"no"}',
      response: {} as never,
      usage: { inputTokens: 7, outputTokens: 2, totalTokens: 9 } as never,
      finishReason: 'stop',
    });
    mockGenerateText.mockRejectedValue(rejection);
    const model = makeModel([candidate('first'), candidate('second')]);

    await expect(
      model.generateStructured({
        role: 'writer',
        systemPrompt: 'sys',
        prompt: 'user',
        schema,
      }),
    ).rejects.toMatchObject({
      name: 'ScriptModelFormatError',
      rejectedText: '{"ok":"no"}',
      usage: { inputTokens: 7, outputTokens: 2, totalTokens: 9 },
    });
    expect(mockGenerateText).toHaveBeenCalledTimes(1);
  });

  it('uses only image-capable routes when images are attached', async () => {
    mockGenerateText.mockResolvedValue({
      output: { ok: true },
      usage: undefined,
    });
    const model = makeModel([
      candidate('text-only'),
      candidate('vision', true),
    ]);
    expect(model.supportsImages('writer')).toBe(true);
    expect(model.supportsImages('reviewer')).toBe(false);

    await model.generateStructured({
      role: 'writer',
      systemPrompt: 'sys',
      prompt: 'user',
      schema,
      images: [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }],
    });

    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({ model: { providerId: 'vision' } }),
    );
  });

  it('rejects image input when no configured route supports vision', async () => {
    const model = makeModel([candidate('text-only')]);
    await expect(
      model.generateStructured({
        role: 'writer',
        systemPrompt: 'sys',
        prompt: 'user',
        schema,
        images: [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }],
      }),
    ).rejects.toThrow(/vision-capable/);
    expect(mockGenerateText).not.toHaveBeenCalled();
  });
});
