import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as aiModule from 'ai';
import { DecisionsModule } from './decisions.module';
import {
  GATE_DECISION_CLIENT,
  gateDecisionResponseSchema,
  type GateDecisionClient,
  type GateDecisionResponse,
} from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';

jest.mock('ai', () => {
  const actualAi = jest.requireActual<typeof import('ai')>('ai');
  return {
    generateText: jest.fn(),
    Output: {
      object: jest.fn(({ schema }: { schema: unknown }) => ({ schema })),
    },
    NoObjectGeneratedError: actualAi.NoObjectGeneratedError,
  };
});

jest.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: jest.fn(() => jest.fn(() => ({}))),
}));

describe('DecisionsModule', () => {
  const mockGenerateText = aiModule.generateText as jest.Mock;

  it('provides the swappable gate decision client token', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule],
    }).compile();

    expect(moduleRef.get(GATE_DECISION_CLIENT)).toBeInstanceOf(
      LlmGateDecisionClient,
    );
  });

  it('uses gate-scoped model settings rather than the shared LLM keys', async () => {
    const env: Record<string, string> = {
      GATE_LLM_API_KEY: 'gate-key',
      GATE_LLM_BASE_URL: 'https://gate.example/v1',
      GATE_LLM_MODEL: 'gate-model',
      LLM_API_KEY: 'shared-key',
      LLM_BASE_URL: 'https://shared.example/v1',
      LLM_MODEL: 'shared-model',
    };
    const get = jest.fn((key: string) => env[key] ?? null);
    const decision: GateDecisionResponse = {
      verdict: 'good',
      score: 72,
      reasonCodes: ['clear_stakes'],
      reason: 'Concrete dilemma with real stakes.',
    };
    mockGenerateText.mockResolvedValue({ output: decision });
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule],
    })
      .overrideProvider(ConfigService)
      .useValue({ get })
      .compile();
    const client = moduleRef.get<GateDecisionClient>(GATE_DECISION_CLIENT);

    await expect(
      client.decide({
        systemPrompt: 'judge this story',
        userPrompt: 'story material',
        responseSchema: gateDecisionResponseSchema,
      }),
    ).resolves.toEqual(decision);

    expect(get).toHaveBeenCalledWith('GATE_LLM_API_KEY');
    expect(get).toHaveBeenCalledWith('GATE_LLM_BASE_URL');
    expect(get).toHaveBeenCalledWith('GATE_LLM_MODEL');
    expect(get).not.toHaveBeenCalledWith('LLM_API_KEY');
    expect(get).not.toHaveBeenCalledWith('LLM_BASE_URL');
    expect(get).not.toHaveBeenCalledWith('LLM_MODEL');
  });
});
