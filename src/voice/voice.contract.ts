import { ScriptData } from '../script/types/script.types';
import { TalkData } from './types/audio.types';

/**
 * Turn a script into a stored audio segment. The words come from script; the
 * voice, the format and the measured length are this slice's business. The
 * caller may pass the channel's persisted reporter voice as cast; the returned
 * TalkData carries the reporter voice identity the service used.
 */
export abstract class VoiceContract {
  abstract synthesizeScript(
    script: ScriptData,
    outputPath: string,
    cast?: { reporterVoiceId?: string | null },
  ): Promise<TalkData>;
}
