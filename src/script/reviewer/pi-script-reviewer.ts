import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentReply,
  PiAgentRuntime,
  PiAgentSession,
} from '../../infrastructure/pi/pi-agent-runtime';
import { resolvePiModelConfig } from '../pi-model-config';
import type { ModelImageInput } from '../../infrastructure/llm/model-image-input';
import {
  REVIEWER_PROMPT_VERSION,
  REVIEWER_SYSTEM_PROMPT,
} from './reviewer-prompts';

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

  prompt(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentReply> {
    return images?.length
      ? this.session.prompt(input, images)
      : this.session.prompt(input);
  }
}

/**
 * Opens the one reviewer Agent for a slot attempt. The reviewer session is
 * separate from the writer session and is always built without tools.
 */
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
