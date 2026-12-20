import { z } from 'zod';
import { GateDecisionRequest } from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';
import { LlmService, StructuredGenerationError } from '../llm/llm.service';

const responseSchema = z.object({ answer: z.string() });
type Answer = z.infer<typeof responseSchema>;

const response: Answer = { answer: 'yes' };

const request: GateDecisionRequest<Answer> = {
  systemPrompt: 'judge this story',
  userPrompt: 'story material',
  responseSchema,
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

  it('returns the structured answer from the configured model using the supplied schema', async () => {
    generateStructured.mockResolvedValue(response);

    await expect(client.decide(request)).resolves.toEqual(response);

    expect(generateStructured).toHaveBeenCalledWith(
      'judge this story',
      'story material',
      responseSchema,
    );
  });

  it('forwards stored image inputs with the request, including schema retries', async () => {
    const images = [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }];
    const rejected = new StructuredGenerationError(
      'Response did not match the schema',
      '{"answer":42}',
    );
    generateStructured
      .mockRejectedValueOnce(rejected)
      .mockResolvedValueOnce(response);

    await expect(client.decide({ ...request, images })).resolves.toEqual(
      response,
    );

    expect(generateStructured).toHaveBeenNthCalledWith(
      1,
      'judge this story',
      'story material',
      responseSchema,
      images,
    );
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('{"answer":42}'),
      responseSchema,
      images,
    );
  });

  it('retries once with the rejected answer and reason attached', async () => {
    const rejected = new StructuredGenerationError(
      'Response did not match the schema',
      '{"answer":42}',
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
      responseSchema,
    );
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('{"answer":42}'),
      responseSchema,
    );
    expect(generateStructured).toHaveBeenNthCalledWith(
      2,
      'judge this story',
      expect.stringContaining('Response did not match the schema'),
      responseSchema,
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
