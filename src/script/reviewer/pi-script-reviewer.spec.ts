import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentRuntime,
  PiAgentSession,
  PiAgentStructuredReply,
} from '../../infrastructure/pi/pi-agent-runtime';
import { PiScriptReviewer } from './pi-script-reviewer';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
} from './reviewer-prompts';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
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

describe('PiScriptReviewer', () => {
  it('uses the fixed reviewer prompt and parses a review through the structured-answer spec', async () => {
    const promptStructured = jest
      .fn()
      .mockResolvedValue(structured({ issues: [] }));
    const session: PiAgentSession = {
      supportsImages: false,
      prompt: jest.fn(),
      promptStructured,
    };
    const runtime = { openSession: jest.fn().mockReturnValue(session) };
    const reviewer = new PiScriptReviewer(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_REVIEWER_PROVIDER: 'anthropic',
        PI_REVIEWER_MODEL: 'reviewer-model',
      }),
    );

    const agent = reviewer.open();

    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      provider: 'anthropic',
      model: 'reviewer-model',
    });
    expect(agent.promptVersion).toBe(REVIEWER_PROMPT_VERSION);
    await expect(agent.promptReview('review it')).resolves.toMatchObject({
      value: { issues: [] },
    });
    const [input, spec] = promptStructured.mock.calls[0] as [
      string,
      { parse: (v: unknown) => unknown },
    ];
    expect(input).toBe('review it');
    expect(spec.parse({ issues: [] })).toEqual({ issues: [] });
    expect(() => spec.parse({ verdict: 'satisfied', issues: [] })).toThrow();
  });

  it('forwards image inputs and an optional base URL override', async () => {
    const promptStructured = jest
      .fn()
      .mockResolvedValue(structured({ issues: [] }));
    const session: PiAgentSession = {
      supportsImages: true,
      prompt: jest.fn(),
      promptStructured,
    };
    const runtime = { openSession: jest.fn().mockReturnValue(session) };
    const reviewer = new PiScriptReviewer(
      runtime as unknown as PiAgentRuntime,
      configWith({
        PI_REVIEWER_PROVIDER: 'openrouter',
        PI_REVIEWER_MODEL: 'amazon/nova-lite-v1',
        PI_REVIEWER_BASE_URL: 'http://mocks:4010/v1',
      }),
    );
    const images = [{ mediaType: 'image/jpeg', dataBase64: '/9j/2Q==' }];
    const agent = reviewer.open();

    await agent.promptReview('review it against the photo', images);

    expect(agent.supportsImages).toBe(true);
    const call = promptStructured.mock.calls[0] as [string, unknown, unknown];
    expect(call[0]).toBe('review it against the photo');
    expect(call[1]).toHaveProperty('jsonSchema');
    expect(call[2]).toBe(images);
    expect(runtime.openSession).toHaveBeenCalledWith({
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      provider: 'openrouter',
      model: 'amazon/nova-lite-v1',
      baseUrl: 'http://mocks:4010/v1',
    });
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
});
