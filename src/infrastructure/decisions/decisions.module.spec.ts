import { Test } from '@nestjs/testing';
import { DecisionsModule } from './decisions.module';
import { GATE_DECISION_CLIENT } from './gate-decision.client';
import { LlmGateDecisionClient } from './llm-gate-decision.client';

describe('DecisionsModule', () => {
  it('provides the swappable gate decision client token', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule],
    }).compile();

    expect(moduleRef.get(GATE_DECISION_CLIENT)).toBeInstanceOf(
      LlmGateDecisionClient,
    );
  });
});
