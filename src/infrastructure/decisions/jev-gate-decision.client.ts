import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type {
  GateDecisionClient,
  GateDecisionRequest,
} from './gate-decision.client';

export const JEV_DEFAULT_MODEL = 'jev-1.16.0';
export const JEV_DEFAULT_BASE_URL = 'https://api.typesafe.ai';
const JEV_TIMEOUT_MS = 30_000;

const jevNoulResponseSchema = z.object({
  answers: z.object({
    good_seed: z.object({
      type: z.literal('noul'),
      noul: z.number().min(0).max(1),
    }),
  }),
});

@Injectable()
export class JevGateDecisionClient implements GateDecisionClient {
  constructor(private readonly config: ConfigService) {}

  async decide(request: GateDecisionRequest): Promise<number> {
    const apiKey = this.config.get<string>('TYPESAFE_API_KEY')?.trim();
    if (!apiKey) {
      throw new Error('TYPESAFE_API_KEY is required for the story gate');
    }
    const baseUrl = (
      this.config.get<string>('GATE_JEV_BASE_URL') ?? JEV_DEFAULT_BASE_URL
    ).replace(/\/+$/, '');
    const model =
      this.config.get<string>('GATE_JEV_MODEL')?.trim() || JEV_DEFAULT_MODEL;

    let response: Response;
    try {
      response = await fetch(baseUrl + '/v1/systemone', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          state: request.state,
          questions: request.questions,
        }),
        signal: AbortSignal.timeout(JEV_TIMEOUT_MS),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error('TypeSafe story gate request failed: ' + detail, {
        cause: error,
      });
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        'TypeSafe story gate request failed with HTTP ' +
          response.status +
          (detail ? ': ' + detail.slice(0, 500) : ''),
      );
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new Error('TypeSafe story gate returned invalid JSON', {
        cause: error,
      });
    }
    const parsed = jevNoulResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new Error(
        'TypeSafe story gate answer is not a valid good_seed Noul: ' +
          z.prettifyError(parsed.error),
      );
    }
    return parsed.data.answers.good_seed.noul;
  }
}
