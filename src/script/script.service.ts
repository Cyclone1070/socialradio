import { Injectable } from '@nestjs/common';
import { ScriptContract } from './script.contract';
import { ScriptOutcome, ScriptRequest } from './types/script.types';
import { ScriptWritingOrchestrator } from './script-writing.orchestrator';

@Injectable()
export class ScriptService implements ScriptContract {
  constructor(private readonly orchestrator: ScriptWritingOrchestrator) {}

  writeScript(request: ScriptRequest): Promise<ScriptOutcome> {
    return this.orchestrator.writeScript(request);
  }
}
