import { Module } from '@nestjs/common';
import { LlmModule } from '../infrastructure/llm/llm.module';
import { ScriptService } from './script.service';
import { ScriptContract } from './script.contract';

@Module({
  imports: [LlmModule],
  providers: [
    ScriptService,
    {
      provide: ScriptContract,
      useClass: ScriptService,
    },
  ],
  exports: [ScriptService, ScriptContract],
})
export class ScriptModule {}
