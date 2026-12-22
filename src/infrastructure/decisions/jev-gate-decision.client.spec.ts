import { ConfigService } from '@nestjs/config';
import { JevGateDecisionClient } from './jev-gate-decision.client';
import type { GateDecisionRequest } from './gate-decision.client';

const request: GateDecisionRequest = {
  state: 'Story state',
  questions: {
    good_seed: {
      type: 'noul',
      instructions: 'Is this a strong seed?',
      criteria: { true: 'Yes meaning', false: 'No meaning' },
    },
  },
};

function config(values: Record<string, string | undefined>): ConfigService {
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('JevGateDecisionClient', () => {
  const fetchMock = jest.fn();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = fetchMock;
    fetchMock.mockReset();
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('posts the Jev state and Noul question and returns the good_seed probability', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          answers: { good_seed: { type: 'noul', noul: 0.83 } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const client = new JevGateDecisionClient(
      config({
        TYPESAFE_API_KEY: 'test-key',
        GATE_JEV_BASE_URL: 'https://api.test/',
        GATE_JEV_MODEL: 'jev-test-model',
      }),
    );

    await expect(client.decide(request)).resolves.toBe(0.83);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.test/v1/systemone',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-key',
          'Content-Type': 'application/json',
        },
      }),
    );
    const firstCall = fetchMock.mock.calls[0] as unknown as [
      string,
      { body?: string },
    ];
    const sent = JSON.parse(firstCall[1].body ?? '') as Record<string, unknown>;
    expect(sent).toMatchObject({
      model: 'jev-test-model',
      state: request.state,
      questions: request.questions,
    });
  });

  it('uses the pinned default model and base URL if not configured', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          answers: { good_seed: { type: 'noul', noul: 0.5 } },
        }),
        { status: 200 },
      ),
    );
    const client = new JevGateDecisionClient(config({ TYPESAFE_API_KEY: 'k' }));
    await client.decide(request);
    const firstCall = fetchMock.mock.calls[0] as unknown as [
      string,
      { body?: string },
    ];
    expect(firstCall[0]).toBe('https://api.typesafe.ai/v1/systemone');
    expect(JSON.parse(firstCall[1].body ?? '')).toMatchObject({
      model: 'jev-1.16.0',
    });
  });

  it.each([
    ['missing key', {}],
    ['http failure', { TYPESAFE_API_KEY: 'k' }],
    ['invalid shape', { TYPESAFE_API_KEY: 'k' }],
    ['out-of-range probability', { TYPESAFE_API_KEY: 'k' }],
  ])('throws on %s', async (name, env) => {
    if (name === 'http failure') {
      fetchMock.mockResolvedValue(new Response('no', { status: 500 }));
    } else if (name === 'invalid shape') {
      fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    } else if (name === 'out-of-range probability') {
      fetchMock.mockResolvedValue(
        new Response(
          JSON.stringify({
            answers: { good_seed: { type: 'noul', noul: 1.2 } },
          }),
          { status: 200 },
        ),
      );
    }
    const client = new JevGateDecisionClient(config(env));
    await expect(client.decide(request)).rejects.toThrow();
  });
});
