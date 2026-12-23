import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { AiSdkGateDecisionClient } from './ai-sdk-gate-decision.client';
import { GATE_DECISION_CLIENT } from './gate-decision.client';

@Module({
  imports: [LlmModule],
  providers: [
    AiSdkGateDecisionClient,
    {
      provide: GATE_DECISION_CLIENT,
      useExisting: AiSdkGateDecisionClient,
    },
  ],
  exports: [GATE_DECISION_CLIENT],
})
export class DecisionsModule {}
