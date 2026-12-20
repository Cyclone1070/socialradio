import { Test } from '@nestjs/testing';
import { ScriptService } from './script.service';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';
import type {
  Script,
  ScriptOutcome,
  ScriptRequest,
} from './types/script.types';

const REQUEST: ScriptRequest = {
  slot: {
    id: 'slot-1',
    kind: 'call_in',
    durationSeconds: 60,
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
    const script: Script = {
      slotId: 'slot-1',
      kind: 'call_in',
      storyIds: ['story-1'],
      outline:
        '## STEP 1: OPEN\n## STEP 2: CALL\n## STEP 3: TALK\n## STEP 4: CLOSE',
      turns: [
        { speaker: 'Nina', text: 'Hello there.', delivery: { style: 'warm' } },
        { speaker: 'Sam', text: 'Hi there.', delivery: { style: 'cheerful' } },
        {
          speaker: 'Caller',
          text: 'This is my story.',
          delivery: { style: 'tender' },
        },
        {
          speaker: 'Nina',
          text: 'Thanks for sharing.',
          delivery: { style: 'calm' },
        },
        { speaker: 'Sam', text: 'Goodbye.', delivery: { style: 'serious' } },
      ],
    };
    const outcome: ScriptOutcome = {
      kind: 'ready',
      script,
      remainingIssues: [],
    };
    const orchestrator = orchestratorReturning(outcome);
    const service = await serviceWith(orchestrator);

    await expect(service.writeScript(REQUEST)).resolves.toBe(outcome);
    expect(orchestrator.writeScript).toHaveBeenCalledWith(REQUEST);
  });

  it('delegates the request and returns a rejected outcome', async () => {
    const outcome: ScriptOutcome = {
      kind: 'rejected',
      rejection: {
        cause: 'hard_validation',
        reason: 'no story',
        slotId: 'slot-1',
        storyIds: [],
      },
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
