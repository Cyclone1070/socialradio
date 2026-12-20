import type { ZodType } from 'zod';
import type { ModelImageInput } from '../llm/model-image-input';

export const GATE_DECISION_CLIENT = Symbol('GATE_DECISION_CLIENT');

/**
 * A gate request carrying the response schema the story slice owns. The client
 * is generic in the answer that schema produces; the adapter defines no
 * response type or schema of its own.
 */
export interface GateDecisionRequest<TDecision> {
  systemPrompt: string;
  userPrompt: string;
  /** Stored raster paths available to the material (metadata only). */
  imagePaths?: readonly string[];
  /** Loaded image bytes; only the adapter decides whether to send them. */
  images?: readonly ModelImageInput[];
  responseSchema: ZodType<TDecision>;
}

export interface GateDecisionClient {
  decide<TDecision>(
    request: GateDecisionRequest<TDecision>,
  ): Promise<TDecision>;
}
