import { ScriptOutcome, ScriptRequest } from './types/script.types';

/**
 * Turn the picked story material into a slot's conversation. The caller supplies
 * only the picked stories; this slice decides what the hosts and reporter say.
 */
export abstract class ScriptContract {
  abstract writeScript(request: ScriptRequest): Promise<ScriptOutcome>;
}
