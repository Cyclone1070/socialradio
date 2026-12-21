import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AiSdkScriptModel } from './ai-sdk-script-model';
import { ScriptModel } from './script-model';

@Module({
  imports: [ConfigModule],
  providers: [{ provide: ScriptModel, useClass: AiSdkScriptModel }],
  exports: [ScriptModel],
})
export class ScriptModelModule {}
