import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentRuntime,
  PiAgentSession,
} from '../../infrastructure/pi/pi-agent-runtime';
import type { PiAgentReply } from '../../infrastructure/pi/pi-agent-runtime';
import type { ScriptRequest } from '../types/script.types';
import { PiScriptWriter } from './pi-script-writer';
import {
  CALL_IN_WRITER_PROMPT_VERSION,
  CALL_IN_WRITER_SYSTEM_PROMPT,
  NEWS_WRITER_PROMPT_VERSION,
  NEWS_WRITER_SYSTEM_PROMPT,
} from './writer-prompts';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

function request(kind: 'call_in' | 'news_roundup'): ScriptRequest {
  return {
    slot: {
      id: 'slot-1',
      kind,
      durationSeconds: 60,
      allowFieldReporter: kind === 'news_roundup',
    },
    stories: [],
  };
}

describe('PiScriptWriter', () => {
  const reply = {
    text: 'Nina: Hello.',
    usage: { input: 1, output: 2, totalTokens: 3 },
    stopReason: 'stop',
  } as unknown as PiAgentReply;

  it('opens one Pi session with the fixed call-in prompt and configured model', async () => {
    const promptMock = jest.fn().mockResolvedValue(reply);
    const session: PiAgentSession = {
      supportsImages: false,
      prompt: promptMock,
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

    expect(runtime.openSession).toHaveBeenCalledTimes(1);
    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: CALL_IN_WRITER_SYSTEM_PROMPT,
      provider: 'openai',
      model: 'writer-model',
    });
    expect(agent.systemPrompt).toBe(CALL_IN_WRITER_SYSTEM_PROMPT);
    expect(agent.promptVersion).toBe(CALL_IN_WRITER_PROMPT_VERSION);
    await expect(agent.prompt('write it')).resolves.toBe(reply);
    expect(promptMock).toHaveBeenCalledWith('write it');
  });

  it('exposes model image capability and forwards image inputs to a vision session', async () => {
    const promptMock = jest.fn().mockResolvedValue(reply);
    const session: PiAgentSession = {
      supportsImages: true,
      prompt: promptMock,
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
    await agent.prompt('write it from the photo', images);

    expect(agent.supportsImages).toBe(true);
    expect(promptMock).toHaveBeenCalledWith('write it from the photo', images);
  });

  it('uses the fixed news prompt for news slots', () => {
    const runtime = {
      openSession: jest.fn().mockReturnValue({
        prompt: jest.fn().mockResolvedValue(reply),
      }),
    };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_WRITER_PROVIDER: 'anthropic',
        PI_WRITER_MODEL: 'news-writer',
      }),
    );

    const agent = writer.open(request('news_roundup'));

    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: NEWS_WRITER_SYSTEM_PROMPT,
      provider: 'anthropic',
      model: 'news-writer',
    });
    expect(agent.promptVersion).toBe(NEWS_WRITER_PROMPT_VERSION);
  });

  it('forwards an optional base URL override to the Pi session', () => {
    const runtime = {
      openSession: jest.fn().mockReturnValue({
        prompt: jest.fn().mockResolvedValue(reply),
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
      systemPrompt: CALL_IN_WRITER_SYSTEM_PROMPT,
      provider: 'openrouter',
      model: 'amazon/nova-lite-v1',
      baseUrl: 'http://mocks:4010/v1',
    });
  });

  it('fails clearly when writer configuration is missing', () => {
    const runtime = { openSession: jest.fn() };
    const writer = new PiScriptWriter(
      runtime as unknown as PiAgentRuntime,
      configWith({}),
    );

    expect(() => writer.open(request('call_in'))).toThrow('PI_WRITER_PROVIDER');
    expect(runtime.openSession).not.toHaveBeenCalled();
  });
});
