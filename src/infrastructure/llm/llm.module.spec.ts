import { Test } from '@nestjs/testing';
import { LlmModule } from './llm.module';
import { ModelConfigStore } from './model-config-store';
import { ModelProviderLoader } from './model-provider-loader';

describe('LlmModule', () => {
  it('provides the config store and dynamic provider loader', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LlmModule],
    }).compile();

    expect(moduleRef.get(ModelConfigStore)).toBeInstanceOf(ModelConfigStore);
    expect(moduleRef.get(ModelProviderLoader)).toBeInstanceOf(
      ModelProviderLoader,
    );
  });
});
