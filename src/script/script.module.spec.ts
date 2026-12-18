import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { createModels } from '@earendil-works/pi-ai';
import { Agent } from '@earendil-works/pi-agent-core';
import { PI_AGENT_CLASS, PI_MODELS } from '../infrastructure/pi/pi.tokens';
import { ScriptModule } from './script.module';
import { ScriptService } from './script.service';
import { ScriptContract } from './script.contract';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';
import type { ScriptRequest } from './types/script.types';

describe('ScriptModule', () => {
  it('wires the Pi writer/reviewer orchestrator and keeps its exports', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ScriptModule],
    })
      .overrideProvider(PI_MODELS)
      .useValue(createModels())
      .overrideProvider(PI_AGENT_CLASS)
      .useValue(Agent)
      .overrideProvider(ConfigService)
      .useValue({
        get: jest.fn((key: string) =>
          key === 'STORAGE_ACCESS_KEY'
            ? 'test-access-key'
            : key === 'STORAGE_SECRET_KEY'
              ? 'test-secret-key'
              : undefined,
        ),
      })
      .compile();

    expect(moduleRef.get(ScriptService)).toBeInstanceOf(ScriptService);
    expect(moduleRef.get(ScriptWritingOrchestrator)).toBeInstanceOf(
      ScriptWritingOrchestrator,
    );
    expect(moduleRef.get(ScriptContract)).toBeInstanceOf(ScriptService);
  });

  it('injects the orchestrator into the service used by ScriptContract', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ScriptModule],
    })
      .overrideProvider(PI_MODELS)
      .useValue(createModels())
      .overrideProvider(PI_AGENT_CLASS)
      .useValue(Agent)
      .overrideProvider(ConfigService)
      .useValue({
        get: jest.fn((key: string) =>
          key === 'STORAGE_ACCESS_KEY'
            ? 'test-access-key'
            : key === 'STORAGE_SECRET_KEY'
              ? 'test-secret-key'
              : undefined,
        ),
      })
      .compile();
    const request: ScriptRequest = {
      slot: {
        id: 'slot-1',
        kind: 'call_in',
        durationSeconds: 60,
        allowFieldReporter: false,
      },
      stories: [],
    };

    const outcome = await moduleRef.get(ScriptContract).writeScript(request);

    expect(outcome.kind).toBe('rejected');
  });
});
