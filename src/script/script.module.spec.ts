import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AiSdkScriptModel } from '../infrastructure/llm/ai-sdk-script-model';
import { ScriptModel } from '../infrastructure/llm/script-model';
import { ScriptModule } from './script.module';
import { ScriptService } from './script.service';
import { ScriptContract } from './script.contract';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';
import { ScriptRequestError, type ScriptRequest } from './types/script.types';

const configService = {
  get: jest.fn((key: string) =>
    key === 'STORAGE_ACCESS_KEY'
      ? 'test-access-key'
      : key === 'STORAGE_SECRET_KEY'
        ? 'test-secret-key'
        : undefined,
  ),
};

describe('ScriptModule', () => {
  it('wires the ScriptModel interface to its AI SDK adapter and keeps its exports', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ScriptModule],
    })
      .overrideProvider(ConfigService)
      .useValue(configService)
      .compile();

    expect(moduleRef.get(ScriptModel)).toBeInstanceOf(AiSdkScriptModel);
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
      .overrideProvider(ConfigService)
      .useValue(configService)
      .compile();
    const request: ScriptRequest = {
      slot: {
        id: 'slot-1',
        kind: 'call_in',
        durationSeconds: 60,
      },
      stories: [],
    };

    await expect(
      moduleRef.get(ScriptContract).writeScript(request),
    ).rejects.toThrow(ScriptRequestError);
  });
});
