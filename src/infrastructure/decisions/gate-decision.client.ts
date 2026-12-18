import { z } from 'zod';
import type { ModelImageInput } from '../llm/model-image-input';

export const GATE_DECISION_CLIENT = Symbol('GATE_DECISION_CLIENT');

export const gateDecisionResponseSchema = z.object({
  verdict: z.enum(['good', 'bad']),
  score: z.number().int().min(0).max(100),
  reasonCodes: z.array(z.string().min(1)),
  reason: z.string().min(1),
  reporterSuitable: z.boolean().optional(),
});

export type GateDecisionResponse = z.infer<typeof gateDecisionResponseSchema>;

export interface GateDecisionPolicy {
  passScore: number;
  reasonCodes: readonly string[];
}

export interface GateDecisionRequest {
  systemPrompt: string;
  userPrompt: string;
  /** Stored raster paths available to the material (metadata only). */
  imagePaths?: readonly string[];
  /** Loaded image bytes; only the adapter decides whether to send them. */
  images?: readonly ModelImageInput[];
  responseSchema: z.ZodType<GateDecisionResponse>;
}

export interface GateDecisionClient {
  decide(request: GateDecisionRequest): Promise<GateDecisionResponse>;
}

export function gateDecisionResponseSchemaFor(
  policy: GateDecisionPolicy,
): z.ZodType<GateDecisionResponse> {
  return gateDecisionResponseSchema.superRefine((decision, ctx) => {
    const meetsScore = decision.score >= policy.passScore;
    if ((decision.verdict === 'good') !== meetsScore) {
      ctx.addIssue({
        code: 'custom',
        path: ['verdict'],
        message: `verdict must be "good" at score ${policy.passScore} or above and "bad" below it`,
      });
    }
    for (const code of decision.reasonCodes) {
      if (!policy.reasonCodes.includes(code)) {
        ctx.addIssue({
          code: 'custom',
          path: ['reasonCodes'],
          message: `unknown reason code: ${code}`,
        });
      }
    }
  });
}
