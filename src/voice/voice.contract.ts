import { Script } from '../script/types/script.types';
import { TalkData, VoiceSynthesisContext } from './types/audio.types';

/**
 * Turn a script into a stored audio segment. The words and each turn's delivery
 * come from the script; voice choice, the format and the measured length are
 * this slice's boundary. Channel context is an explicit argument: rotation is
 * per channel and the voice-service is stateless.
 */
export abstract class VoiceContract {
  abstract synthesizeScript(
    script: Script,
    outputPath: string,
    context: VoiceSynthesisContext,
  ): Promise<TalkData>;
}
