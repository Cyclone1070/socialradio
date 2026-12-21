import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DeepSeekLlmProvider } from './deepseek-llm-provider';
import { LlmProviderRegistry, LLM_PROVIDERS } from './llm-provider';
import { LlmService } from './llm.service';

@Module({
  imports: [ConfigModule],
  providers: [
    DeepSeekLlmProvider,
    {
      provide: LLM_PROVIDERS,
      inject: [DeepSeekLlmProvider],
      // Add another provider implementation to this list and select its id in
      // LLM_PROVIDER (or a role's *_LLM_PROVIDER). No caller changes are needed.
      useFactory: (deepSeek: DeepSeekLlmProvider) => [deepSeek],
    },
    LlmProviderRegistry,
    LlmService,
  ],
  exports: [LlmService, LlmProviderRegistry],
})
export class LlmModule {}
