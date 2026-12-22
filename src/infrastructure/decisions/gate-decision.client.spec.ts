import type {
  GateDecisionClient,
  GateDecisionRequest,
} from './gate-decision.client';

describe('gate decision client contract', () => {
  it('uses a Jev-shaped state and good_seed Noul request', async () => {
    const request: GateDecisionRequest = {
      state: 'story state',
      questions: {
        good_seed: {
          type: 'noul',
          instructions: 'Is this a strong seed?',
          criteria: { true: 'yes', false: 'no' },
        },
      },
    };
    const client: GateDecisionClient = {
      decide: () => Promise.resolve(0.8),
    };
    await expect(client.decide(request)).resolves.toBe(0.8);
  });
});
