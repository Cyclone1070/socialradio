import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type {
  PiAgentRuntime,
  PiAgentSession,
  PiAgentStructuredReply,
  PiStructuredAnswerSpec,
} from '../../infrastructure/pi/pi-agent-runtime';
import { resolvePiModelConfig } from '../pi-model-config';
import type { ModelImageInput } from '../../infrastructure/llm/model-image-input';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
} from './reviewer-prompts';
import { parseScriptReview, scriptReviewSchema } from './review.schema';
import type { ScriptReview } from './review.schema';

const reviewAnswerSpec: PiStructuredAnswerSpec<ScriptReview> = {
  jsonSchema: z.toJSONSchema(scriptReviewSchema),
  parse: (value) => parseScriptReview(value),
};

export class PiReviewerAgent {
  readonly supportsImages: boolean;

  constructor(
    private readonly session: PiAgentSession,
    readonly systemPrompt: string,
    readonly promptVersion: string,
    readonly provider: string,
    readonly model: string,
  ) {
    this.supportsImages = session.supportsImages === true;
  }

  promptReview(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentStructuredReply<ScriptReview>> {
    return images?.length
      ? this.session.promptStructured(input, reviewAnswerSpec, images)
      : this.session.promptStructured(input, reviewAnswerSpec);
  }
}

/** Opens a fresh reviewer Agent for one review. */
export class PiScriptReviewer {
  constructor(
    private readonly runtime: PiAgentRuntime,
    private readonly config: ConfigService,
  ) {}

  open(): PiReviewerAgent {
    const { provider, model, baseUrl } = resolvePiModelConfig(
      this.config,
      'reviewer',
    );
    const session = this.runtime.openSession({
      systemPrompt: REVIEWER_SYSTEM_PROMPT,
      provider,
      model,
      ...(baseUrl ? { baseUrl } : {}),
    });
    return new PiReviewerAgent(
      session,
      REVIEWER_SYSTEM_PROMPT,
      REVIEWER_PROMPT_VERSION,
      provider,
      model,
    );
  }
}
