import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentReply,
  PiAgentRuntime,
  PiAgentSession,
} from '../../infrastructure/pi/pi-agent-runtime';
import { PiScriptReviewer } from './pi-script-reviewer';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
} from './reviewer-prompts';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('PiScriptReviewer', () => {
  it('opens one Pi session with the fixed reviewer prompt and configured model', async () => {
    const reply = {
      text: '{}',
      usage: { input: 1, output: 1, totalTokens: 2 },
      stopReason: 'stop',
    } as unknown as PiAgentReply;
    const promptMock = jest.fn().mockResolvedValue(reply);
    const session: PiAgentSession = { prompt: promptMock };
    const runtime = { openSession: jest.fn().mockReturnValue(session) };
    const reviewer = new PiScriptReviewer(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_REVIEWER_PROVIDER: 'anthropic',
        PI_REVIEWER_MODEL: 'reviewer-model',
      }),
    );

    const agent = reviewer.open();

    expect(runtime.openSession).toHaveBeenCalledTimes(1);
    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      provider: 'anthropic',
      model: 'reviewer-model',
    });
    expect(agent.systemPrompt).toBe(REVIEWER_SYSTEM_PROMPT);
    expect(agent.promptVersion).toBe(REVIEWER_PROMPT_VERSION);
    await expect(agent.prompt('review it')).resolves.toBe(reply);
    expect(promptMock).toHaveBeenCalledWith('review it');
  });

  it('fails clearly when reviewer configuration is missing', () => {
    const runtime = { openSession: jest.fn() };
    const reviewer = new PiScriptReviewer(
      runtime as unknown as PiAgentRuntime,
      configWith({ PI_REVIEWER_PROVIDER: 'anthropic' }),
    );

    expect(() => reviewer.open()).toThrow('PI_REVIEWER_MODEL');
    expect(runtime.openSession).not.toHaveBeenCalled();
  });

  it('forwards an optional base URL override to the Pi session', () => {
    const runtime = {
      openSession: jest.fn().mockReturnValue({
        prompt: jest.fn().mockResolvedValue({}),
      }),
    };
    const reviewer = new PiScriptReviewer(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_REVIEWER_PROVIDER: 'openrouter',
        PI_REVIEWER_MODEL: 'amazon/nova-lite-v1',
        PI_REVIEWER_BASE_URL: 'http://mocks:4010/v1',
      }),
    );

    reviewer.open();

    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      provider: 'openrouter',
      model: 'amazon/nova-lite-v1',
      baseUrl: 'http://mocks:4010/v1',
    });
  });
});
