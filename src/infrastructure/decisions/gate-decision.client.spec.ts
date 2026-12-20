import { z } from 'zod';
import {
  type GateDecisionClient,
  type GateDecisionRequest,
} from './gate-decision.client';

describe('gate decision client contract', () => {
  it('is generic in the response schema and value the story slice supplies', async () => {
    const schema = z.strictObject({ answer: z.enum(['yes', 'no']) });
    type Answer = z.infer<typeof schema>;
    const client: GateDecisionClient = {
      decide<T>(request: GateDecisionRequest<T>): Promise<T> {
        return Promise.resolve(request.responseSchema.parse({ answer: 'yes' }));
      },
    };
    const request: GateDecisionRequest<Answer> = {
      systemPrompt: 'judge',
      userPrompt: 'material',
      responseSchema: schema,
    };

    await expect(client.decide(request)).resolves.toEqual({ answer: 'yes' });
  });
});
