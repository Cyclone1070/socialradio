import { Script } from '../script/types/script.types';
import { TalkData } from './types/audio.types';

/**
 * Turn a script into a stored audio segment. The words and each turn's delivery
 * come from the script; the voice, the format and the measured length are this
 * slice's business. Voice, language and seed belong to the voice service.
 */
export abstract class VoiceContract {
  abstract synthesizeScript(
    script: Script,
    outputPath: string,
  ): Promise<TalkData>;
}
