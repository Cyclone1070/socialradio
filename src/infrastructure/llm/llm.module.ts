import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ModelConfigStore } from './model-config-store';
import { ModelProviderLoader } from './model-provider-loader';

@Module({
  imports: [ConfigModule],
  providers: [ModelConfigStore, ModelProviderLoader],
  exports: [ModelConfigStore, ModelProviderLoader],
})
export class LlmModule {}
