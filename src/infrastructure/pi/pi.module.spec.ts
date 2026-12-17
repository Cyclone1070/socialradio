import { Test } from '@nestjs/testing';
import { createModels } from '@earendil-works/pi-ai';
import { PiModule } from './pi.module';
import { PiAgentRuntime } from './pi-agent-runtime';
import { PI_MODELS } from './pi.tokens';

describe('PiModule', () => {
  it('provides the Pi agent runtime for an injected model registry', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PiModule],
    })
      .overrideProvider(PI_MODELS)
      .useValue(createModels())
      .compile();

    expect(moduleRef.get(PiAgentRuntime)).toBeInstanceOf(PiAgentRuntime);
  });
});
