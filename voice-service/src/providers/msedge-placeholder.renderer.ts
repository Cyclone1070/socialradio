import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { decodeMp3ToSpeechWav } from '../speech-audio';
import type {
  BaseVoiceId,
  RenderedClip,
  SpeechRenderJob,
  SpeechRenderResult,
  SpeechRenderer,
  SpeechTurnPlan,
} from '../speech-renderer';
import { cleanSpokenText } from '../voices';

/**
 * Developer/test adapter only. The locked engine is libra-openvoice-v2.
 * Voice mapping is intentionally local to this adapter, not casting data.
 */
export const MSEDGE_PLACEHOLDER_VOICES: Record<BaseVoiceId, string> = {
  nina: 'en-US-JennyNeural',
  sam: 'en-US-GuyNeural',
  bob: 'en-US-ChristopherNeural',
  sofia: 'en-AU-NatashaNeural',
  aliya: 'en-GB-MaisieNeural',
  omar: 'en-US-MichelleNeural',
  jon: 'en-US-MichelleNeural',
  maya: 'en-GB-SoniaNeural',
};

export const msedgeVoiceFor = (voice: BaseVoiceId): string =>
  MSEDGE_PLACEHOLDER_VOICES[voice];

async function synthesizeTurnMp3(plan: SpeechTurnPlan): Promise<Buffer> {
  const text = cleanSpokenText(plan.text);
  const voice = msedgeVoiceFor(plan.voice.performer);
  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(
        voice,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
      );
      const { audioStream } = tts.toStream(text);
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        audioStream.on('data', (chunk: Buffer) => chunks.push(chunk));
        audioStream.on('end', () => resolve());
        audioStream.on('error', (err: Error) => reject(err));
      });
      return Buffer.concat(chunks);
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw new Error('TTS turn synthesis failed');
}

export class MsEdgePlaceholderRenderer implements SpeechRenderer {
  readonly id = 'msedge-placeholder';

  async render(job: SpeechRenderJob): Promise<SpeechRenderResult> {
    const clips: RenderedClip[] = [];
    for (const plan of job.turns) {
      const mp3 = await synthesizeTurnMp3(plan);
      const wav = await decodeMp3ToSpeechWav(mp3);
      clips.push({
        turnId: plan.turnId,
        audio: wav,
        sampleRate: 24000,
        channels: 1,
      });
    }
    return { jobId: job.jobId, rendererId: this.id, clips };
  }
}

export const createMsEdgePlaceholderRenderer = (): SpeechRenderer =>
  new MsEdgePlaceholderRenderer();
