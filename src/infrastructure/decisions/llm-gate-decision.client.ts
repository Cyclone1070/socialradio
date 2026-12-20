import { Injectable } from '@nestjs/common';
import type {
  GateDecisionClient,
  GateDecisionRequest,
} from './gate-decision.client';
import { LlmService, StructuredGenerationError } from '../llm/llm.service';

@Injectable()
export class LlmGateDecisionClient implements GateDecisionClient {
  constructor(private readonly llmService: LlmService) {}

  async decide<TDecision>(
    request: GateDecisionRequest<TDecision>,
  ): Promise<TDecision> {
    try {
      return await this.generate(request, request.userPrompt);
    } catch (error) {
      if (!(error instanceof StructuredGenerationError)) throw error;
      return this.retryWithRejectedAnswer(request, error);
    }
  }

  private retryWithRejectedAnswer<TDecision>(
    request: GateDecisionRequest<TDecision>,
    rejection: StructuredGenerationError,
  ): Promise<TDecision> {
    const rejectedAnswer = rejection.rejectedText ?? '(no answer returned)';
    const prompt = [
      request.userPrompt,
      '',
      'The previous answer was rejected.',
      'Rejected answer:',
      rejectedAnswer,
      `Reason: ${rejection.message}`,
      'Return only a JSON object that matches the required schema.',
    ].join('\n');

    return this.generate(request, prompt);
  }

  private generate<TDecision>(
    request: GateDecisionRequest<TDecision>,
    userPrompt: string,
  ): Promise<TDecision> {
    if (request.images?.length) {
      return this.llmService.generateStructured(
        request.systemPrompt,
        userPrompt,
        request.responseSchema,
        request.images,
      );
    }
    return this.llmService.generateStructured(
      request.systemPrompt,
      userPrompt,
      request.responseSchema,
    );
  }
}
