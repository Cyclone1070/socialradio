import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LlmService } from '../llm/llm.service';
import { GATE_DECISION_CLIENT } from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';

const GATE_LLM_SERVICE = Symbol('GATE_LLM_SERVICE');

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: GATE_LLM_SERVICE,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new LlmService(configService, 'GATE_LLM', 'LLM'),
    },
    {
      provide: GATE_DECISION_CLIENT,
      inject: [GATE_LLM_SERVICE],
      useFactory: (llmService: LlmService) =>
        new LlmGateDecisionClient(llmService),
    },
  ],
  exports: [GATE_DECISION_CLIENT],
})
export class DecisionsModule {}
