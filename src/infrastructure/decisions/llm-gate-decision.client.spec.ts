import {
  gateDecisionResponseSchema,
  GateDecisionRequest,
  GateDecisionResponse,
} from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';
import { LlmService, StructuredGenerationError } from '../llm/llm.service';

const response: GateDecisionResponse = {
  verdict: 'good',
  score: 72,
  reasonCodes: ['clear_stakes'],
  reason: 'A concrete dilemma with enough detail to carry a call-in.',
  reporterSuitable: false,
};

const request: GateDecisionRequest = {
  systemPrompt: 'judge this story',
  userPrompt: 'story material',
  responseSchema: gateDecisionResponseSchema,
};

describe('LlmGateDecisionClient', () => {
  let generateStructured: jest.Mock;
  let client: LlmGateDecisionClient;

  beforeEach(() => {
    generateStructured = jest.fn();
    client = new LlmGateDecisionClient({
      generateStructured,
    } as unknown as LlmService);
  });

  it('returns the structured gate answer from the configured model', async () => {
    generateStructured.mockResolvedValue(response);

    await expect(client.decide(request)).resolves.toEqual(response);

    expect(generateStructured).toHaveBeenCalledWith(
      'judge this story',
      'story material',
      gateDecisionResponseSchema,
    );
  });

  it('retries once with the rejected answer and reason attached', async () => {
    const rejected = new StructuredGenerationError(
      'Response did not match the schema',
      '{"verdict":"bad","score":95}',
    );
    generateStructured
      .mockRejectedValueOnce(rejected)
      .mockResolvedValueOnce(response);

    await expect(client.decide(request)).resolves.toEqual(response);

    expect(generateStructured).toHaveBeenCalledTimes(2);
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('story material'),
      gateDecisionResponseSchema,
    );
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('{"verdict":"bad","score":95}'),
      gateDecisionResponseSchema,
    );
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('Response did not match the schema'),
      gateDecisionResponseSchema,
    );
  });

  it('surfaces a second structured failure instead of retrying forever', async () => {
    const rejection = new StructuredGenerationError(
      'Response did not match the schema',
      'still wrong',
    );
    generateStructured.mockRejectedValue(rejection);

    await expect(client.decide(request)).rejects.toBe(rejection);
    expect(generateStructured).toHaveBeenCalledTimes(2);
  });

  it('does not retry provider outages', async () => {
    const outage = new Error('provider unavailable');
    generateStructured.mockRejectedValue(outage);

    await expect(client.decide(request)).rejects.toBe(outage);
    expect(generateStructured).toHaveBeenCalledTimes(1);
  });
});
