import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { MsEdgeTTS } from 'msedge-tts';
import {
  MsEdgePlaceholderRenderer,
  msedgeVoiceFor,
} from './msedge-placeholder.renderer';
import { buildSpeechJob } from '../speech-plan';
import { parseSpeechWav } from '../speech-audio';
import { Script, Turn } from '../types';
import { testVoiceCatalog } from '../voice-catalog.fixture';
import { createVoiceCaster } from '../voices';

const FIXTURES = join(__dirname, '..', '..', 'fixtures');
const jenny = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-JennyNeural.mp3'));
const guy = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-GuyNeural.mp3'));

const turn = (speaker: string, text: string): Turn => ({
  speaker,
  text,
  delivery: { style: 'warm' },
});
const script: Script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  turns: [
    turn('Nina', '<laugh> Hello <unknown> there.'),
    turn('Sam', 'Plain <note> line.'),
  ],
};

function job() {
  const catalog = testVoiceCatalog();
  const casting = createVoiceCaster(catalog).cast(script.turns);
  return buildSpeechJob(script, catalog, casting);
}

afterEach(() => jest.restoreAllMocks());

describe('MsEdgePlaceholderRenderer', () => {
  it('is explicit about its id and translates only its eight base voices', () => {
    expect(new MsEdgePlaceholderRenderer().id).toBe('msedge-placeholder');
    expect(msedgeVoiceFor('nina')).toBe('en-US-JennyNeural');
    expect(msedgeVoiceFor('sam')).toBe('en-US-GuyNeural');
  });

  it('removes validated vocal tags only, sends the performer voice, and returns canonical WAV clips', async () => {
    const seenText: string[] = [];
    const seenVoices: string[] = [];
    jest
      .spyOn(MsEdgeTTS.prototype, 'setMetadata')
      .mockImplementation((voiceName) => {
        seenVoices.push(voiceName);
        return Promise.resolve();
      });
    jest.spyOn(MsEdgeTTS.prototype, 'toStream').mockImplementation((text) => {
      seenText.push(text);
      return {
        audioStream: Readable.from([seenText.length === 1 ? jenny() : guy()]),
        metadataStream: null,
      };
    });

    const result = await new MsEdgePlaceholderRenderer().render(job());
    expect(seenText).toEqual(['Hello <unknown> there.', 'Plain <note> line.']);
    expect(seenVoices).toEqual(['en-US-JennyNeural', 'en-US-GuyNeural']);
    expect(result.rendererId).toBe('msedge-placeholder');
    expect(result.clips.map((clip) => clip.turnId)).toEqual([
      'turn-0',
      'turn-1',
    ]);
    expect(
      result.clips.every((clip) => parseSpeechWav(clip.audio).sampleCount > 0),
    ).toBe(true);
    expect(result.clips[0].sampleRate).toBe(24000);
    expect(result.clips[0].channels).toBe(1);
  });
});
