import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { GATE_DECISION_CLIENT } from './gate-decision.client';
import { JevGateDecisionClient } from './jev-gate-decision.client';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: GATE_DECISION_CLIENT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new JevGateDecisionClient(configService),
    },
  ],
  exports: [GATE_DECISION_CLIENT],
})
export class DecisionsModule {}
