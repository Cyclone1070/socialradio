import { Test } from '@nestjs/testing';
import { DecisionsModule } from './decisions.module';
import {
  GATE_DECISION_CLIENT,
  type GateDecisionClient,
} from './gate-decision.client';
import { AiSdkGateDecisionClient } from './ai-sdk-gate-decision.client';

describe('DecisionsModule', () => {
  it('provides the config-driven AI SDK gate decision client token', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule],
    }).compile();

    expect(
      moduleRef.get<GateDecisionClient>(GATE_DECISION_CLIENT),
    ).toBeInstanceOf(AiSdkGateDecisionClient);
  });
});
