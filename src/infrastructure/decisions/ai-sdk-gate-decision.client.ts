import { Injectable } from '@nestjs/common';
import { experimental_decide } from 'ai';
import { ModelProviderLoader } from '../llm/model-provider-loader';
import { runModelFallback } from '../llm/model-fallback';
import type {
  GateDecisionClient,
  GateDecisionRequest,
} from './gate-decision.client';

/**
 * The story gate as a typed AI SDK decision call. The direct TypeSafe shape's
 * `noul` question maps to the shared decision API's `boolean` question type.
 * The route order comes from config; a failed or malformed answer tries the next
 * decision route.
 */
@Injectable()
export class AiSdkGateDecisionClient implements GateDecisionClient {
  constructor(private readonly candidates: ModelProviderLoader) {}

  async decide(request: GateDecisionRequest): Promise<number> {
    const routes = await this.candidates.candidatesFor('story_gate');
    return runModelFallback(routes, (candidate) =>
      this.decideWithCandidate(candidate.model, request),
    );
  }

  private async decideWithCandidate(
    model: unknown,
    request: GateDecisionRequest,
  ): Promise<number> {
    const question = request.questions.good_seed;
    const result = await experimental_decide({
      model: model as never,
      state: request.state,
      questions: {
        good_seed: {
          type: 'boolean' as const,
          instructions: question.instructions,
          criteria: question.criteria,
        },
      },
      maxRetries: 0,
    });
    const answer = result.answers.good_seed;
    if (
      !answer ||
      answer.type !== 'boolean' ||
      typeof answer.probability !== 'number' ||
      !Number.isFinite(answer.probability) ||
      answer.probability < 0 ||
      answer.probability > 1
    ) {
      throw new Error(
        'Decision model did not return a valid good_seed probability',
      );
    }
    return answer.probability;
  }
}
