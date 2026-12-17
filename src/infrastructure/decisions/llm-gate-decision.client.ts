import { Injectable } from '@nestjs/common';
import {
  GateDecisionClient,
  GateDecisionRequest,
  GateDecisionResponse,
} from './gate-decision.client';
import { LlmService, StructuredGenerationError } from '../llm/llm.service';

@Injectable()
export class LlmGateDecisionClient implements GateDecisionClient {
  constructor(private readonly llmService: LlmService) {}

  async decide(request: GateDecisionRequest): Promise<GateDecisionResponse> {
    try {
      return await this.llmService.generateStructured(
        request.systemPrompt,
        request.userPrompt,
        request.responseSchema,
      );
    } catch (error) {
      if (!(error instanceof StructuredGenerationError)) throw error;
      return this.retryWithRejectedAnswer(request, error);
    }
  }

  private retryWithRejectedAnswer(
    request: GateDecisionRequest,
    rejection: StructuredGenerationError,
  ): Promise<GateDecisionResponse> {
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

    return this.llmService.generateStructured(
      request.systemPrompt,
      prompt,
      request.responseSchema,
    );
  }
}
