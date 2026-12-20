import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { MsEdgeTTS } from 'msedge-tts';
import { seedForTurn, synthesizeTrack, TurnSeedInput } from './synthesizer';
import {
  CALLER_VOICE_POOL,
  createVoiceCaster,
  voiceForSpeaker,
} from './voices';
import { LibraSpeechRequest, Script, Turn, TurnDelivery } from './types';

const FIXTURES = join(__dirname, '..', 'fixtures');
const guy = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-GuyNeural.mp3'));
const jenny = (): Buffer =>
  readFileSync(join(FIXTURES, 'turn-en-US-JennyNeural.mp3'));

const turn = (
  speaker: string,
  text: string,
  delivery: TurnDelivery = { style: 'warm' },
): Turn => ({ speaker, text, delivery });

const scriptOf = (turns: Turn[], overrides: Partial<Script> = {}): Script => ({
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  outline: 'STEP 1: open. STEP 2: call. STEP 3: answer. STEP 4: close.',
  turns,
  ...overrides,
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('synthesizeTrack', () => {
  it('speaks every turn in order with the complete per-turn Libra request', async () => {
    const requests: LibraSpeechRequest[] = [];
    const script = scriptOf([
      turn('Nina', '<laugh> Welcome back.', { style: 'wry', pace: 'slow' }),
      turn('Sam', 'Glad to be here.', { style: 'warm' }),
    ]);
    const track = await synthesizeTrack(script, (request) => {
      requests.push(request);
      return Promise.resolve(requests.length === 1 ? jenny() : guy());
    });

    expect(requests).toHaveLength(2);
    expect(Object.keys(requests[0]).sort()).toEqual([
      'language',
      'pace',
      'seed',
      'style',
      'text',
      'voice',
    ]);
    expect(requests[0]).toMatchObject({
      text: '<laugh> Welcome back.',
      voice: voiceForSpeaker('Nina'),
      language: 'en',
      style: 'wry',
      pace: 'slow',
    });
    expect(requests[0].seed).toBe(
      seedForTurn({
        kind: 'call_in',
        slotId: 'slot-1',
        turnIndex: 0,
        speaker: 'Nina',
        text: '<laugh> Welcome back.',
        delivery: { style: 'wry', pace: 'slow' },
      }),
    );
    expect(Object.keys(requests[1]).sort()).toEqual([
      'language',
      'seed',
      'style',
      'text',
      'voice',
    ]);
    expect(requests[1]).toMatchObject({
      text: 'Glad to be here.',
      voice: voiceForSpeaker('Sam'),
      language: 'en',
      style: 'warm',
    });

    expect(track.audio.length).toBe(jenny().length + guy().length);
    // The fixtures are real audio that ffprobe measured at 4.632s together.
    expect(track.seconds).toBeCloseTo(4.632, 3);
    expect(track.callerVoiceIds).toBeUndefined();
  });

  it('drops a turn that is nothing but a vocal tag and keeps the original turn position for the seed', async () => {
    const requests: LibraSpeechRequest[] = [];
    await synthesizeTrack(
      scriptOf([turn('Nina', '<long pause>'), turn('Sam', 'Still here.')]),
      (request) => {
        requests.push(request);
        return Promise.resolve(guy());
      },
    );

    expect(requests.map((request) => request.text)).toEqual(['Still here.']);
    expect(requests[0].seed).toBe(
      seedForTurn({
        kind: 'call_in',
        slotId: 'slot-1',
        turnIndex: 1,
        speaker: 'Sam',
        text: 'Still here.',
        delivery: { style: 'warm' },
      }),
    );
  });

  it('drops a turn that is nothing but stage direction', async () => {
    const spoken: string[] = [];
    await synthesizeTrack(
      scriptOf([turn('Nina', '(long pause)'), turn('Sam', 'Still here.')]),
      (request) => {
        spoken.push(request.text);
        return Promise.resolve(guy());
      },
    );

    expect(spoken).toEqual(['Still here.']);
  });

  it('refuses a script with nothing to speak instead of returning silence', async () => {
    await expect(
      synthesizeTrack(scriptOf([turn('Nina', '[sighs]')]), () =>
        Promise.resolve(guy()),
      ),
    ).rejects.toThrow(/no turns/i);
  });

  it('routes Caller through the caster and reports the caller identity', async () => {
    const requests: LibraSpeechRequest[] = [];
    const caster = createVoiceCaster();
    const track = await synthesizeTrack(
      scriptOf([turn('Nina', 'We are live.'), turn('Caller', 'Hi Nina.')]),
      (request) => {
        requests.push(request);
        return Promise.resolve(jenny());
      },
      { caster },
    );

    expect(requests.map((request) => request.voice)).toEqual([
      voiceForSpeaker('Nina'),
      CALLER_VOICE_POOL[0],
    ]);
    expect(track.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
  });

  it('rotates callers when a caster is reused across requests', async () => {
    const caster = createVoiceCaster();
    const firstSpoken: string[] = [];
    const first = await synthesizeTrack(
      scriptOf([turn('Caller', 'First caller.'), turn('Nina', 'Thanks.')]),
      (request) => {
        firstSpoken.push(request.voice);
        return Promise.resolve(guy());
      },
      { caster },
    );
    const secondSpoken: string[] = [];
    const second = await synthesizeTrack(
      scriptOf([turn('Caller', 'Second caller.'), turn('Nina', 'Thanks.')]),
      (request) => {
        secondSpoken.push(request.voice);
        return Promise.resolve(jenny());
      },
      { caster },
    );

    expect(firstSpoken).toEqual([
      CALLER_VOICE_POOL[0],
      voiceForSpeaker('Nina'),
    ]);
    expect(first.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
    expect(secondSpoken).toEqual([
      CALLER_VOICE_POOL[1],
      voiceForSpeaker('Nina'),
    ]);
    expect(second.callerVoiceIds).toEqual([CALLER_VOICE_POOL[1]]);
  });

  it('produces the same seeds when the same script is synthesized twice', async () => {
    const script = scriptOf([
      turn('Nina', 'Welcome back.', { style: 'wry', pace: 'slow' }),
      turn('Sam', 'Good to be here.'),
    ]);
    const seedsFor = async (): Promise<number[]> => {
      const seeds: number[] = [];
      await synthesizeTrack(script, (request) => {
        seeds.push(request.seed);
        return Promise.resolve(guy());
      });
      return seeds;
    };

    expect(await seedsFor()).toEqual(await seedsFor());
  });

  it('logs the complete request, including its seed, before speaking', async () => {
    const info = jest.fn<void, unknown[]>();
    await synthesizeTrack(
      scriptOf([turn('Nina', 'Hello.')]),
      () => Promise.resolve(guy()),
      { logger: { info } },
    );

    expect(info).toHaveBeenCalledTimes(1);
    const logged = info.mock.calls[0][0] as { request: LibraSpeechRequest };
    const message = info.mock.calls[0][1] as string;
    expect(message).toBe('Libra speech request');
    expect(logged.request).toMatchObject({
      text: 'Hello.',
      voice: voiceForSpeaker('Nina'),
      language: 'en',
      style: 'warm',
    });
    expect(Number.isInteger(logged.request.seed)).toBe(true);
  });
});

describe('seedForTurn', () => {
  const input: TurnSeedInput = {
    kind: 'call_in',
    slotId: 'slot-1',
    turnIndex: 0,
    speaker: 'Nina',
    text: 'Welcome back.',
    delivery: { style: 'warm', pace: 'slow' },
  };

  it('is deterministic from the same script content and turn position', () => {
    expect(seedForTurn({ ...input })).toBe(seedForTurn({ ...input }));
    expect(seedForTurn(input)).toBe(1444326141);
  });

  it('is a non-negative 31-bit integer', () => {
    const seed = seedForTurn(input);
    expect(Number.isInteger(seed)).toBe(true);
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(seed).toBeLessThanOrEqual(0x7fffffff);
  });

  it('changes with turn position and with content', () => {
    const seed = seedForTurn(input);
    expect(seedForTurn({ ...input, turnIndex: 1 })).not.toBe(seed);
    expect(seedForTurn({ ...input, text: 'Welcome back!' })).not.toBe(seed);
    expect(seedForTurn({ ...input, kind: 'news_roundup' })).not.toBe(seed);
    expect(seedForTurn({ ...input, slotId: 'slot-2' })).not.toBe(seed);
    expect(seedForTurn({ ...input, speaker: 'Sam' })).not.toBe(seed);
    expect(
      seedForTurn({ ...input, delivery: { style: 'cheerful', pace: 'slow' } }),
    ).not.toBe(seed);
    expect(seedForTurn({ ...input, delivery: { style: 'warm' } })).not.toBe(
      seed,
    );
  });
});

describe('LibraSpeechRequest', () => {
  it('requires style by construction, so pace cannot exist without it', () => {
    // @ts-expect-error style is required on every Libra speech request
    const request: LibraSpeechRequest = {
      text: 'Hello.',
      voice: 'nina',
      language: 'en',
      pace: 'slow',
      seed: 1,
    };

    expect(request.pace).toBe('slow');
  });
});

describe('the placeholder msedge synthesizer', () => {
  it('accepts the complete request and removes only validated tag spans before speaking', async () => {
    const seenText: string[] = [];
    const seenVoices: string[] = [];
    const setMetadata = jest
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

    const track = await synthesizeTrack(
      scriptOf([
        turn('Nina', '<laugh> Hello <unknown> there.', {
          style: 'wry',
          pace: 'slow',
        }),
        turn('Sam', 'Plain <note> line.'),
      ]),
    );

    expect(seenText).toEqual(['Hello <unknown> there.', 'Plain <note> line.']);
    expect(seenVoices).toEqual(['en-US-JennyNeural', 'en-US-GuyNeural']);
    expect(setMetadata).toHaveBeenCalledTimes(2);
    expect(track.seconds).toBeCloseTo(4.632, 3);
  });
});
