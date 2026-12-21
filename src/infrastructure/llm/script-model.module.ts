import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AiSdkScriptModel } from './ai-sdk-script-model';
import { LlmModule } from './llm.module';
import { ScriptModel } from './script-model';

@Module({
  imports: [ConfigModule, LlmModule],
  providers: [{ provide: ScriptModel, useClass: AiSdkScriptModel }],
  exports: [ScriptModel],
})
export class ScriptModelModule {}
