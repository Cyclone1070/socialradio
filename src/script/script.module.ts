import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PiModule } from '../infrastructure/pi/pi.module';
import { ScriptService } from './script.service';
import { ScriptContract } from './script.contract';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';

@Module({
  imports: [PiModule, ConfigModule],
  providers: [
    ScriptService,
    ScriptWritingOrchestrator,
    {
      provide: ScriptContract,
      useClass: ScriptService,
    },
  ],
  exports: [ScriptService, ScriptContract],
})
export class ScriptModule {}
