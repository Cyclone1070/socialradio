import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentRuntime,
  PiAgentSession,
  PiAgentStructuredReply,
} from '../../infrastructure/pi/pi-agent-runtime';
import type { ScriptRequest, WriterScriptReply } from '../types/script.types';
import { PiScriptWriter } from './pi-script-writer';
import {
  CALL_IN_WRITER_PROMPT_VERSION,
  NEWS_WRITER_PROMPT_VERSION,
  WRITER_SYSTEM_PROMPT,
} from './writer-prompts';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function request(kind: 'call_in' | 'news_roundup'): ScriptRequest {
  return {
    slot: { id: 'slot-1', kind, durationSeconds: 60 },
    stories: [],
  };
}

function structured<T>(value: T): PiAgentStructuredReply<T> {
  return {
    value,
    text: '',
    usage: {
      input: 1,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 3,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'toolUse',
  };
}

describe('PiScriptWriter', () => {
  it('opens one session with the shared writer prompt, the kind version and the configured model', async () => {
    const value: WriterScriptReply = {
      turns: [{ speaker: 'Nina', text: 'Hi.', delivery: { style: 'warm' } }],
    };
    const promptStructured = jest.fn().mockResolvedValue(structured(value));
    const session: PiAgentSession = {
      supportsImages: false,
      prompt: jest.fn(),
      promptStructured,
    };
    const runtime = { openSession: jest.fn().mockReturnValue(session) };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_WRITER_PROVIDER: 'openai',
        PI_WRITER_MODEL: 'writer-model',
      }),
    );

    const agent = writer.open(request('call_in'));

    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: WRITER_SYSTEM_PROMPT,
      provider: 'openai',
      model: 'writer-model',
    });
    expect(agent.promptVersion).toBe(CALL_IN_WRITER_PROMPT_VERSION);
    await expect(agent.promptScript('write it')).resolves.toMatchObject({
      value,
    });
    const [input, spec] = promptStructured.mock.calls[0] as [
      string,
      { jsonSchema: unknown; parse: (v: unknown) => unknown },
    ];
    expect(input).toBe('write it');
    expect(spec.jsonSchema).toMatchObject({ type: 'object' });
    expect(spec.parse(value)).toEqual(value);
    expect(() => spec.parse({ nope: true })).toThrow();
  });

  it('exposes model image capability and forwards image inputs', async () => {
    const promptStructured = jest
      .fn()
      .mockResolvedValue(structured({ turns: [] }));
    const session: PiAgentSession = {
      supportsImages: true,
      prompt: jest.fn(),
      promptStructured,
    };
    const runtime = { openSession: jest.fn().mockReturnValue(session) };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_WRITER_PROVIDER: 'openrouter',
        PI_WRITER_MODEL: 'amazon/nova-lite-v1',
      }),
    );
    const images = [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }];
    const agent = writer.open(request('call_in'));

    await agent.promptScript('write it from the photo', images);

    expect(agent.supportsImages).toBe(true);
    const call = promptStructured.mock.calls[0] as [string, unknown, unknown];
    expect(call[0]).toBe('write it from the photo');
    expect(call[1]).toHaveProperty('jsonSchema');
    expect(call[2]).toBe(images);
  });

  it('uses the news version for news slots and has an outline spec too', async () => {
    const promptStructured = jest
      .fn()
      .mockResolvedValue(structured({ outline: 'STEP 1' }));
    const runtime = {
      openSession: jest.fn().mockReturnValue({
        supportsImages: false,
        prompt: jest.fn(),
        promptStructured,
      }),
    };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_WRITER_PROVIDER: 'anthropic',
        PI_WRITER_MODEL: 'news-writer',
      }),
    );

    const news = writer.open(request('news_roundup'));
    expect(news.promptVersion).toBe(NEWS_WRITER_PROMPT_VERSION);
    await news.promptOutline('outline task');
    const call = promptStructured.mock.calls[0] as [string, unknown];
    expect(call[0]).toBe('outline task');
    expect(call[1]).toHaveProperty('jsonSchema');
  });

  it('forwards an optional base URL override and fails clearly without configuration', () => {
    const runtime = {
      openSession: jest.fn().mockReturnValue({
        supportsImages: false,
        prompt: jest.fn(),
        promptStructured: jest.fn(),
      }),
    };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_WRITER_PROVIDER: 'openrouter',
        PI_WRITER_MODEL: 'amazon/nova-lite-v1',
        PI_WRITER_BASE_URL: 'http://mocks:4010/v1',
      }),
    );
    writer.open(request('call_in'));
    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: WRITER_SYSTEM_PROMPT,
      provider: 'openrouter',
      model: 'amazon/nova-lite-v1',
      baseUrl: 'http://mocks:4010/v1',
    });

    const missing = new PiScriptWriter(
      { openSession: jest.fn() } as unknown as PiAgentRuntime,
      configWith({}),
    );
    expect(() => missing.open(request('call_in'))).toThrow(
      'PI_WRITER_PROVIDER',
    );
  });
});
