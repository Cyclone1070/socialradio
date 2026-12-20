import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { LlmService } from './llm.service';
import * as aiModule from 'ai';
import { z } from 'zod';
import { createDeepSeek } from '@ai-sdk/deepseek';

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

jest.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: jest.fn(() => jest.fn(() => ({}))),
}));

describe('LlmService', () => {
  let service: LlmService;

  const mockStreamText = aiModule.streamText as jest.Mock<any>;
  const mockGenerateText = aiModule.generateText as jest.Mock<any>;

  // Named so it can be re-installed in beforeEach: several tests override it,
  // and jest.clearAllMocks() does not clear implementations, so an override
  // would otherwise leak into every test that follows.
  const defaultConfigGet = (key: string): string | null => {
    if (key === 'LLM_API_KEY') return 'test-key';
    if (key === 'LLM_BASE_URL') return 'https://opencode.ai/zen/v1';
    if (key === 'LLM_MODEL') return 'deepseek-chat';
    return null;
  };

  const mockConfigService = {
    get: jest.fn(defaultConfigGet),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LlmService,
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<LlmService>(LlmService);
    jest.clearAllMocks();
    mockConfigService.get.mockImplementation(defaultConfigGet);
  });

  it('should stream text via streamText with firstChunkMs, chunkMs, and totalMs timeouts', async () => {
    async function* fakeStream() {
      await Promise.resolve();
      yield 'Chunk 1, ';
      yield 'Chunk 2.';
    }

    mockStreamText.mockReturnValue({
      textStream: fakeStream(),
    });

    const result = await service.generateText('sys prompt', 'user prompt');

    expect(mockStreamText).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'sys prompt',
        prompt: 'user prompt',
        timeout: {
          firstChunkMs: 30000,
          chunkMs: 15000,
          totalMs: 300000,
        },
      }),
    );
    expect(result).toBe('Chunk 1, Chunk 2.');
  });

  it('returns the structured object generated for a supplied schema', async () => {
    const schema = z.object({
      verdict: z.enum(['good', 'bad']),
      score: z.number(),
    });
    const output = { verdict: 'good', score: 88 } as const;
    mockGenerateText.mockResolvedValue({ output });

    await expect(
      service.generateStructured('gate system', 'gate user', schema),
    ).resolves.toEqual(output);

    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'gate system',
        prompt: 'gate user',
      }),
    );
    expect(aiModule.Output.object).toHaveBeenCalledWith({ schema });
  });

  it('sends stored image bytes to the explicit vision model for structured calls', async () => {
    const schema = z.object({ verdict: z.enum(['good', 'bad']) });
    mockGenerateText.mockResolvedValue({ output: { verdict: 'good' } });
    mockConfigService.get.mockImplementation((key: string) =>
      key === 'LLM_VISION_MODEL'
        ? 'deepseek-v4-flash-vision-exp'
        : defaultConfigGet(key),
    );
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    await service.generateStructured('gate system', 'gate user', schema, [
      { mediaType: 'image/png', dataBase64: bytes.toString('base64') },
    ]);

    expect(createDeepSeek).toHaveBeenCalledWith({
      apiKey: 'test-key',
      baseURL: 'https://opencode.ai/zen/v1',
    });
    expect(createDeepSeek).toHaveBeenCalledTimes(1);
    expect(mockGenerateText).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'gate system',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'gate user' },
              { type: 'image', image: bytes, mediaType: 'image/png' },
            ],
          },
        ],
      }),
    );
  });

  it('refuses image input unless a vision model is explicitly configured', async () => {
    const schema = z.object({ verdict: z.enum(['good', 'bad']) });
    const images = [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }];

    await expect(
      service.generateStructured('gate system', 'gate user', schema, images),
    ).rejects.toThrow(
      'LLM vision model name is not configured (set LLM_VISION_MODEL)',
    );
    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it('refuses a configured model that is not on the vision capability list', async () => {
    const schema = z.object({ verdict: z.enum(['good', 'bad']) });
    mockConfigService.get.mockImplementation((key: string) =>
      key === 'LLM_VISION_MODEL' ? 'deepseek-chat' : defaultConfigGet(key),
    );
    const images = [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }];

    await expect(
      service.generateStructured('gate system', 'gate user', schema, images),
    ).rejects.toThrow('not a vision-capable DeepSeek model');
    expect(mockGenerateText).not.toHaveBeenCalled();
  });

  it('surfaces a structured generation failure', async () => {
    mockGenerateText.mockRejectedValue(new Error('No object generated'));

    await expect(
      service.generateStructured('sys', 'user', z.object({ ok: z.boolean() })),
    ).rejects.toThrow('No object generated');
  });

  it('reads gate-prefixed settings without consulting the shared LLM keys', async () => {
    const gateEnv: Record<string, string> = {
      GATE_LLM_API_KEY: 'gate-key',
      GATE_LLM_BASE_URL: 'https://gate.example/v1/',
      GATE_LLM_MODEL: 'cheap-gate-model',
    };
    const scopedConfig = {
      get: jest.fn((key: string) => gateEnv[key] ?? null),
    };
    mockStreamText.mockReturnValue({
      textStream: (async function* generate() {
        await Promise.resolve();
        yield 'gate answer';
      })(),
    });
    const scoped = new LlmService(
      scopedConfig as unknown as ConfigService,
      'GATE_LLM',
      'LLM',
    );

    await expect(scoped.generateText('sys', 'user')).resolves.toBe(
      'gate answer',
    );

    expect(scopedConfig.get).toHaveBeenCalledWith('GATE_LLM_API_KEY');
    expect(scopedConfig.get).toHaveBeenCalledWith('GATE_LLM_BASE_URL');
    expect(scopedConfig.get).toHaveBeenCalledWith('GATE_LLM_MODEL');
    expect(scopedConfig.get).not.toHaveBeenCalledWith('LLM_API_KEY');
    expect(scopedConfig.get).not.toHaveBeenCalledWith('LLM_BASE_URL');
    expect(scopedConfig.get).not.toHaveBeenCalledWith('LLM_MODEL');
  });

  it('falls back to the shared LLM keys when gate settings are absent', async () => {
    const sharedEnv: Record<string, string> = {
      LLM_API_KEY: 'shared-key',
      LLM_BASE_URL: 'https://shared.example/v1',
      LLM_MODEL: 'shared-model',
    };
    const scopedConfig = {
      get: jest.fn((key: string) => sharedEnv[key] ?? null),
    };
    mockStreamText.mockReturnValue({
      textStream: (async function* generate() {
        await Promise.resolve();
        yield 'fallback answer';
      })(),
    });
    const scoped = new LlmService(
      scopedConfig as unknown as ConfigService,
      'GATE_LLM',
      'LLM',
    );

    await expect(scoped.generateText('sys', 'user')).resolves.toBe(
      'fallback answer',
    );

    expect(scopedConfig.get).toHaveBeenCalledWith('GATE_LLM_API_KEY');
    expect(scopedConfig.get).toHaveBeenCalledWith('LLM_API_KEY');
    expect(scopedConfig.get).toHaveBeenCalledWith('LLM_MODEL');
  });

  it('reports a rejected structured response with its text and reason', async () => {
    const rejection = new aiModule.NoObjectGeneratedError({
      message: 'Response did not match the schema',
      text: '{"score":"bad"}',
      response: {} as never,
      usage: {} as never,
      finishReason: 'stop',
    });
    mockGenerateText.mockRejectedValue(rejection);

    await expect(
      service.generateStructured('sys', 'user', z.object({ ok: z.boolean() })),
    ).rejects.toMatchObject({
      name: 'StructuredGenerationError',
      message: 'Response did not match the schema',
      rejectedText: '{"score":"bad"}',
    });
  });

  it('should throw error if LLM API key is not configured', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'LLM_API_KEY') return null;
      return 'val';
    });

    await expect(service.generateText('sys', 'user')).rejects.toThrow(
      'LLM API key is not configured (set LLM_API_KEY)',
    );
  });

  it('should throw error if LLM base URL is not configured', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'LLM_BASE_URL') return null;
      return 'val';
    });

    await expect(service.generateText('sys', 'user')).rejects.toThrow(
      'LLM base URL is not configured (set LLM_BASE_URL)',
    );
  });

  it('should throw error if LLM model name is not configured', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'LLM_MODEL') return null;
      return 'val';
    });

    await expect(service.generateText('sys', 'user')).rejects.toThrow(
      'LLM model name is not configured (set LLM_MODEL)',
    );
  });

  it('should surface a provider error instead of returning an empty script', async () => {
    // The AI SDK does not throw from streamText: it reports the failure through
    // onError and ends the stream. That is how a retired model silently became
    // a zero-character script during playback.
    mockStreamText.mockImplementation(
      (options: { onError?: (event: { error: unknown }) => void }) => {
        options.onError?.({ error: new Error('Model is unavailable') });
        return {
          textStream: (function* generate() {
            yield '';
          })(),
        };
      },
    );

    await expect(service.generateText('sys', 'user')).rejects.toThrow(
      'Model is unavailable',
    );
  });
});
