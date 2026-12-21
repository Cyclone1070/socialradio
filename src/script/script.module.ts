import { Module } from '@nestjs/common';
import { ScriptModelModule } from '../infrastructure/llm/script-model.module';
import { StorageModule } from '../infrastructure/storage/storage.module';
import { ScriptService } from './script.service';
import { ScriptContract } from './script.contract';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';

@Module({
  imports: [ScriptModelModule, StorageModule],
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
