import * as aiModule from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { z } from 'zod';
import type { ConfigService } from '@nestjs/config';
import { AiSdkScriptModel } from './ai-sdk-script-model';
import { DeepSeekLlmProvider } from './deepseek-llm-provider';
import { LlmProviderRegistry } from './llm-provider';

jest.mock('ai', () => {
  const actualAi = jest.requireActual<typeof import('ai')>('ai');
  return {
    streamText: jest.fn(),
    generateText: jest.fn(),
    Output: {
      object: jest.fn(({ schema }: { schema: unknown }) => ({ schema })),
    },
    NoObjectGeneratedError: actualAi.NoObjectGeneratedError,
  };
});

jest.mock('@ai-sdk/deepseek', () => ({ createDeepSeek: jest.fn() }));

const answerSchema = z.object({ ok: z.boolean() });
const mockGenerateText = aiModule.generateText as jest.Mock;
const mockCreateDeepSeek = createDeepSeek as jest.Mock;

describe('AiSdkScriptModel', () => {
  const settings: Record<string, string> = {
    LLM_API_KEY: 'shared-key',
    LLM_BASE_URL: 'https://llm.example/v1',
    WRITER_LLM_MODEL: 'writer-model',
    REVIEWER_LLM_MODEL: 'reviewer-model',
  };
  const config = {
    get: jest.fn((key: string) => settings[key] ?? null),
  } as unknown as ConfigService;
  const deepseekModel = jest.fn((model: string) => ({ model }));
  let model: AiSdkScriptModel;

  beforeEach(() => {
    jest.clearAllMocks();
    for (const key of Object.keys(settings)) {
      if (
        ![
          'LLM_API_KEY',
          'LLM_BASE_URL',
          'WRITER_LLM_MODEL',
          'REVIEWER_LLM_MODEL',
        ].includes(key)
      ) {
        delete settings[key];
      }
    }
    settings.LLM_API_KEY = 'shared-key';
    settings.LLM_BASE_URL = 'https://llm.example/v1';
    settings.WRITER_LLM_MODEL = 'writer-model';
    settings.REVIEWER_LLM_MODEL = 'reviewer-model';
    mockCreateDeepSeek.mockImplementation(() => deepseekModel);
    model = new AiSdkScriptModel(
      config,
      new LlmProviderRegistry([new DeepSeekLlmProvider()]),
    );
  });

  it('maps the writer and reviewer roles to their own configured models', async () => {
    mockGenerateText.mockResolvedValue({
      output: { ok: true },
      usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 },
    });

    const writer = await model.generateStructured({
      role: 'writer',
      systemPrompt: 'writer system',
      prompt: 'writer user',
      schema: answerSchema,
    });
    const reviewer = await model.generateStructured({
      role: 'reviewer',
      systemPrompt: 'reviewer system',
      prompt: 'reviewer user',
      schema: answerSchema,
    });

    expect(writer).toEqual({
      value: { ok: true },
      usage: { inputTokens: 12, outputTokens: 3, totalTokens: 15 },
    });
    expect(reviewer.value).toEqual({ ok: true });
    expect(mockGenerateText).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        system: 'writer system',
        prompt: 'writer user',
        model: { model: 'writer-model' },
      }),
    );
    expect(mockGenerateText).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        system: 'reviewer system',
        prompt: 'reviewer user',
        model: { model: 'reviewer-model' },
      }),
    );
  });

  it('uses a role vision model only when one is configured and forwards image bytes', async () => {
    settings.WRITER_LLM_VISION_MODEL = 'deepseek-v4-flash-vision-exp';
    mockGenerateText.mockResolvedValue({
      output: { ok: true },
      usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
    });

    expect(model.supportsImages('writer')).toBe(true);
    expect(model.supportsImages('reviewer')).toBe(false);
    await model.generateStructured({
      role: 'writer',
      systemPrompt: 'sys',
      prompt: 'user',
      schema: answerSchema,
      images: [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }],
    });

    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { model: 'deepseek-v4-flash-vision-exp' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'user' },
              {
                type: 'image',
                image: Buffer.from('iVBORw0KGgo=', 'base64'),
                mediaType: 'image/png',
              },
            ],
          },
        ],
      }),
    );
  });

  it('converts a schema-invalid AI SDK answer into a typed format error with usage and rejected text', async () => {
    const rejection = new aiModule.NoObjectGeneratedError({
      message: 'Response did not match the schema',
      text: '{"ok":"no"}',
      response: {} as never,
      usage: { inputTokens: 7, outputTokens: 2, totalTokens: 9 } as never,
      finishReason: 'stop',
    });
    mockGenerateText.mockRejectedValue(rejection);

    await expect(
      model.generateStructured({
        role: 'writer',
        systemPrompt: 'sys',
        prompt: 'user',
        schema: answerSchema,
      }),
    ).rejects.toMatchObject({
      name: 'ScriptModelFormatError',
      rejectedText: '{"ok":"no"}',
      usage: { inputTokens: 7, outputTokens: 2, totalTokens: 9 },
    });
  });

  it('leaves provider failures untouched', async () => {
    const failure = new Error('provider unavailable');
    mockGenerateText.mockRejectedValue(failure);

    await expect(
      model.generateStructured({
        role: 'writer',
        systemPrompt: 'sys',
        prompt: 'user',
        schema: answerSchema,
      }),
    ).rejects.toBe(failure);
  });
});
