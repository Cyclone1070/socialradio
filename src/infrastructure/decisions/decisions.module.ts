import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { GATE_DECISION_CLIENT } from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';

@Module({
  imports: [LlmModule],
  providers: [
    LlmGateDecisionClient,
    { provide: GATE_DECISION_CLIENT, useExisting: LlmGateDecisionClient },
  ],
  exports: [GATE_DECISION_CLIENT],
})
export class DecisionsModule {}
