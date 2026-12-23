import * as aiModule from 'ai';
import type { ModelProviderLoader } from '../llm/model-provider-loader';
import { AiSdkGateDecisionClient } from './ai-sdk-gate-decision.client';

jest.mock('ai', () => {
  const actualAi = jest.requireActual<typeof import('ai')>('ai');
  return { ...actualAi, experimental_decide: jest.fn() };
});

const mockDecide = aiModule.experimental_decide as jest.Mock;
const request = {
  state: 'A story about rent',
  questions: {
    good_seed: {
      type: 'noul' as const,
      instructions: 'Is this a good seed?',
      criteria: { true: 'Yes, promising', false: 'No, not enough' },
    },
  },
};

function candidate(providerId: string) {
  return {
    role: 'story_gate' as const,
    kind: 'decision' as const,
    providerId,
    modelId: 'jev-model-' + providerId,
    model: { providerId },
    vision: false,
  };
}

function clientFor(candidates: ReturnType<typeof candidate>[]) {
  const loader = {
    candidatesFor: jest.fn(() => Promise.resolve(candidates)),
  } as unknown as ModelProviderLoader;
  return new AiSdkGateDecisionClient(loader);
}

describe('AiSdkGateDecisionClient', () => {
  beforeEach(() => jest.clearAllMocks());

  it('calls AI SDK experimental_decide with a boolean question and returns its probability', async () => {
    mockDecide.mockResolvedValue({
      answers: { good_seed: { type: 'boolean', probability: 0.84 } },
    });

    await expect(
      clientFor([candidate('gateway')]).decide(request),
    ).resolves.toBe(0.84);

    expect(mockDecide).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { providerId: 'gateway' },
        state: 'A story about rent',
        maxRetries: 0,
        questions: {
          good_seed: {
            type: 'boolean',
            instructions: 'Is this a good seed?',
            criteria: { true: 'Yes, promising', false: 'No, not enough' },
          },
        },
      }),
    );
  });

  it('falls over to the next decision route when the first call fails', async () => {
    mockDecide.mockRejectedValueOnce(new Error('quota')).mockResolvedValueOnce({
      answers: { good_seed: { type: 'boolean', probability: 0.16 } },
    });

    await expect(
      clientFor([candidate('first'), candidate('second')]).decide(request),
    ).resolves.toBe(0.16);
    expect(mockDecide).toHaveBeenCalledTimes(2);
    expect(mockDecide).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ model: { providerId: 'second' } }),
    );
  });

  it('tries the next route when a decision answer has the wrong shape', async () => {
    mockDecide
      .mockResolvedValueOnce({
        answers: { good_seed: { type: 'noul', noul: 0.5 } },
      })
      .mockResolvedValueOnce({
        answers: { good_seed: { type: 'boolean', probability: 0.9 } },
      });

    await expect(
      clientFor([candidate('first'), candidate('second')]).decide(request),
    ).resolves.toBe(0.9);
    expect(mockDecide).toHaveBeenCalledTimes(2);
  });
});
