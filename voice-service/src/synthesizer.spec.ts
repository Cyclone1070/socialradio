import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { synthesizeTrack } from './synthesizer';
import {
  CALLER_VOICE_POOL,
  REPORTER_VOICE_POOL,
  createVoiceCaster,
} from './voices';

const FIXTURES = join(__dirname, '..', 'fixtures');
const guy = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-GuyNeural.mp3'));
const jenny = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-JennyNeural.mp3'));

describe('synthesizeTrack', () => {
  it('speaks every turn in order, cast per speaker, and measures what it produced', async () => {
    const spoken: { text: string; voice: string }[] = [];
    const track = await synthesizeTrack(
      [
        { speaker: 'Nina', text: '[laughs] Welcome back.' },
        { speaker: 'Sam', text: 'Glad to be here.' },
      ],
      (text, voice) => {
        spoken.push({ text, voice });
        return Promise.resolve(spoken.length === 1 ? jenny() : guy());
      },
    );

    // Stage directions stripped before they reach a voice, and the persona cast.
    expect(spoken).toEqual([
      { text: 'Welcome back.', voice: 'en-US-JennyNeural' },
      { text: 'Glad to be here.', voice: 'en-US-GuyNeural' },
    ]);
    expect(track.audio.length).toBe(guy().length + jenny().length);
    // The fixtures are real audio that ffprobe measured at 4.632s together.
    expect(track.seconds).toBeCloseTo(4.632, 3);
    expect(track.reporterVoiceId).toBeUndefined();
    expect(track.callerVoiceIds).toBeUndefined();
  });

  it('drops a turn that is nothing but stage direction', async () => {
    const spoken: string[] = [];
    await synthesizeTrack(
      [
        { speaker: 'Nina', text: '(long pause)' },
        { speaker: 'Sam', text: 'Still here.' },
      ],
      (text) => {
        spoken.push(text);
        return Promise.resolve(guy());
      },
    );

    expect(spoken).toEqual(['Still here.']);
  });

  it('refuses a script with nothing to speak instead of returning silence', async () => {
    await expect(
      synthesizeTrack([{ speaker: 'Nina', text: '[sighs]' }], () =>
        Promise.resolve(guy()),
      ),
    ).rejects.toThrow(/no turns/i);
  });

  it('routes Caller and Reporter through the caster and reports the cast it used', async () => {
    const spoken: { text: string; voice: string }[] = [];
    const caster = createVoiceCaster();
    const track = await synthesizeTrack(
      [
        { speaker: 'Nina', text: 'We are live.' },
        { speaker: 'Caller', text: 'Hi Nina.' },
        { speaker: 'Reporter', text: 'From the scene.' },
      ],
      (text, voice) => {
        spoken.push({ text, voice });
        return Promise.resolve(jenny());
      },
      { caster, cast: { reporterVoiceId: 'en-US-EricNeural' } },
    );

    expect(spoken).toEqual([
      { text: 'We are live.', voice: 'en-US-JennyNeural' },
      { text: 'Hi Nina.', voice: CALLER_VOICE_POOL[0] },
      { text: 'From the scene.', voice: 'en-US-EricNeural' },
    ]);
    expect(track.reporterVoiceId).toBe('en-US-EricNeural');
    expect(track.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
  });

  it('assigns a reporter voice from the pool and rotates callers when a caster is reused', async () => {
    const caster = createVoiceCaster();
    const firstSpoken: string[] = [];
    const first = await synthesizeTrack(
      [
        { speaker: 'Caller', text: 'First caller.' },
        { speaker: 'Reporter', text: 'First report.' },
      ],
      (_text, voice) => {
        firstSpoken.push(voice);
        return Promise.resolve(guy());
      },
      { caster },
    );
    const secondSpoken: string[] = [];
    const second = await synthesizeTrack(
      [
        { speaker: 'Caller', text: 'Second caller.' },
        { speaker: 'Nina', text: 'Thanks.' },
      ],
      (_text, voice) => {
        secondSpoken.push(voice);
        return Promise.resolve(jenny());
      },
      { caster },
    );

    expect(firstSpoken).toEqual([CALLER_VOICE_POOL[0], REPORTER_VOICE_POOL[0]]);
    expect(first.reporterVoiceId).toBe(REPORTER_VOICE_POOL[0]);
    expect(first.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
    expect(secondSpoken).toEqual([CALLER_VOICE_POOL[1], 'en-US-JennyNeural']);
    expect(second.reporterVoiceId).toBeUndefined();
    expect(second.callerVoiceIds).toEqual([CALLER_VOICE_POOL[1]]);
  });

  it('keeps using a supplied reporter voice on later requests', async () => {
    const caster = createVoiceCaster();
    const spoken: string[] = [];
    const turnToAudio = (_text: string, voice: string): Promise<Buffer> => {
      spoken.push(voice);
      return Promise.resolve(guy());
    };
    await synthesizeTrack(
      [{ speaker: 'Reporter', text: 'Live.' }],
      turnToAudio,
      { caster, cast: { reporterVoiceId: REPORTER_VOICE_POOL[1] } },
    );
    await synthesizeTrack(
      [{ speaker: 'Reporter', text: 'Again.' }],
      turnToAudio,
      { caster, cast: { reporterVoiceId: REPORTER_VOICE_POOL[1] } },
    );

    expect(spoken).toEqual([REPORTER_VOICE_POOL[1], REPORTER_VOICE_POOL[1]]);
  });
});
