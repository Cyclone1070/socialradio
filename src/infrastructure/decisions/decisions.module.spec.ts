import { Test } from '@nestjs/testing';
import { DecisionsModule } from './decisions.module';
import {
  GATE_DECISION_CLIENT,
  type GateDecisionClient,
} from './gate-decision.client';
import { JevGateDecisionClient } from './jev-gate-decision.client';

describe('DecisionsModule', () => {
  it('provides the Jev gate decision client token', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule],
    }).compile();

    expect(
      moduleRef.get<GateDecisionClient>(GATE_DECISION_CLIENT),
    ).toBeInstanceOf(JevGateDecisionClient);
  });
});
