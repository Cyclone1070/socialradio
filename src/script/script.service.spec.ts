import { Test } from '@nestjs/testing';
import { ScriptService } from './script.service';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';
import type {
  ScriptData,
  ScriptOutcome,
  ScriptRequest,
} from './types/script.types';

const REQUEST: ScriptRequest = {
  slot: {
    id: 'slot-1',
    kind: 'call_in',
    durationSeconds: 60,
    allowFieldReporter: false,
  },
  stories: [],
};

function orchestratorReturning(outcome: ScriptOutcome): {
  writeScript: jest.Mock;
} {
  return { writeScript: jest.fn().mockResolvedValue(outcome) };
}

async function serviceWith(orchestrator: {
  writeScript: jest.Mock;
}): Promise<ScriptService> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      ScriptService,
      { provide: ScriptWritingOrchestrator, useValue: orchestrator },
    ],
  }).compile();
  return moduleRef.get(ScriptService);
}

describe('ScriptService.writeScript', () => {
  it('delegates the request and returns a ready outcome', async () => {
    const script: ScriptData = {
      slotId: 'slot-1',
      kind: 'call_in',
      storyIds: ['story-1'],
      turns: [{ speaker: 'Nina', text: 'Hello there.' }],
    };
    const outcome: ScriptOutcome = { kind: 'ready', script };
    const orchestrator = orchestratorReturning(outcome);
    const service = await serviceWith(orchestrator);

    await expect(service.writeScript(REQUEST)).resolves.toBe(outcome);
    expect(orchestrator.writeScript).toHaveBeenCalledWith(REQUEST);
  });

  it('delegates the request and returns a rejected outcome', async () => {
    const outcome: ScriptOutcome = {
      kind: 'rejected',
      rejection: { reason: 'no story', slotId: 'slot-1', storyIds: [] },
    };
    const orchestrator = orchestratorReturning(outcome);
    const service = await serviceWith(orchestrator);

    await expect(service.writeScript(REQUEST)).resolves.toBe(outcome);
    expect(orchestrator.writeScript).toHaveBeenCalledWith(REQUEST);
  });

  it('propagates orchestrator failures instead of swallowing them', async () => {
    const orchestrator = {
      writeScript: jest.fn().mockRejectedValue(new Error('provider outage')),
    };
    const service = await serviceWith(orchestrator);

    await expect(service.writeScript(REQUEST)).rejects.toThrow(
      'provider outage',
    );
  });

  it('requires the Pi writer/reviewer orchestrator at construction', async () => {
    await expect(
      Test.createTestingModule({ providers: [ScriptService] }).compile(),
    ).rejects.toThrow('ScriptWritingOrchestrator');
  });
});
