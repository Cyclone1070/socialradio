import request from 'supertest';
import { createApp } from './app';
import {
  NothingToSpeakError,
  Script,
  TURN_PACES,
  TURN_STYLES,
  Track,
} from './types';

const audio = Buffer.from([0xff, 0xf3, 0x64, 0xc4]);

const script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  outline: 'STEP 1: open. STEP 2: call. STEP 3: answer. STEP 4: close.',
  turns: [
    {
      speaker: 'Nina',
      text: 'Hello.',
      delivery: { style: 'warm' },
    },
  ],
};

describe('the voice service HTTP surface', () => {
  const appWith = (synthesize: (script: Script) => Promise<Track>) =>
    createApp(synthesize);

  it('answers a script with the audio, its length and the cast it used', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockResolvedValue({ audio, seconds: 2.5 });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send(script);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('audio/mpeg');
    // The caller stores this number as the segment's length, so it travels with
    // the audio rather than being recomputed by whoever receives it.
    expect(res.headers['x-duration-seconds']).toBe('2.5');
    expect(res.headers['x-caller-voice-ids']).toBeUndefined();
    expect(res.body).toEqual(audio);
    expect(synthesize).toHaveBeenCalledWith(script);
  });

  it('carries every turn delivery across the HTTP boundary', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockResolvedValue({ audio, seconds: 2.5 });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send({
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: '<laugh> Hello.',
            delivery: { style: 'wry', pace: 'slow' },
          },
          {
            speaker: 'Sam',
            text: 'Glad to be here.',
            delivery: { style: 'cheerful', pace: 'fast' },
          },
        ],
      });

    expect(res.status).toBe(200);
    expect(synthesize).toHaveBeenCalledWith(
      expect.objectContaining({
        turns: [
          {
            speaker: 'Nina',
            text: '<laugh> Hello.',
            delivery: { style: 'wry', pace: 'slow' },
          },
          {
            speaker: 'Sam',
            text: 'Glad to be here.',
            delivery: { style: 'cheerful', pace: 'fast' },
          },
        ],
      }),
    );
  });

  it('accepts every style and both paces, and an optional pace', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockResolvedValue({ audio, seconds: 2.5 });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send({
        ...script,
        turns: TURN_STYLES.map((style, index) => ({
          speaker: index % 2 === 0 ? 'Nina' : 'Sam',
          text: `Line ${index + 1}.`,
          delivery: {
            style,
            ...(index === 0 ? { pace: TURN_PACES[0] } : {}),
            ...(index === 1 ? { pace: TURN_PACES[1] } : {}),
          },
        })),
      });

    expect(res.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it('accepts the null outline of a news script', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockResolvedValue({ audio, seconds: 2.5 });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send({ ...script, kind: 'news_roundup', outline: null });

    expect(res.status).toBe(200);
  });

  it('returns the caller voices in response headers', async () => {
    const synthesize = jest.fn<Promise<Track>, [Script]>().mockResolvedValue({
      audio,
      seconds: 2.5,
      callerVoiceIds: ['sofia'],
    });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send(script);

    expect(res.status).toBe(200);
    expect(res.headers['x-caller-voice-ids']).toBe('sofia');
    expect(synthesize).toHaveBeenCalledWith(script);
  });

  it.each([
    [
      'a legacy postId script',
      { postId: 'p1', turns: [{ speaker: 'Dave', text: 'Hello.' }] },
    ],
    ['an unknown script kind', { ...script, kind: 'interview' }],
    [
      'missing story ids',
      {
        slotId: 'slot-1',
        kind: 'call_in',
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'warm' },
          },
        ],
      },
    ],
    ['a turn without text', { ...script, turns: [{ speaker: 'Nina' }] }],
    [
      'a turn without delivery',
      { ...script, turns: [{ speaker: 'Nina', text: 'Hello.' }] },
    ],
    [
      'a turn without a style',
      {
        ...script,
        turns: [{ speaker: 'Nina', text: 'Hello.', delivery: {} }],
      },
    ],
    [
      'a style outside the twelve',
      {
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'neutral' },
          },
        ],
      },
    ],
    [
      'a pace outside slow and fast',
      {
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'warm', pace: 'medium' },
          },
        ],
      },
    ],
    [
      'an unknown delivery field',
      {
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'warm', seed: 7 },
          },
        ],
      },
    ],
    [
      'a writer-supplied voice, language or seed on a turn',
      {
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'warm' },
            voice: 'nina',
            language: 'en',
            seed: 7,
          },
        ],
      },
    ],
    ['an unknown top-level field', { ...script, extra: true }],
  ])('refuses a body that is not a script: %s', async (_name, body) => {
    const synthesize = jest.fn<Promise<Track>, [Script]>();

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send(body);

    expect(res.status).toBe(400);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('answers 400 when the script has nothing to speak', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockRejectedValue(
        new NothingToSpeakError('script has no turns to speak'),
      );

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send({ ...script, turns: [] });

    expect(res.status).toBe(400);
  });

  it('answers 500 when the engine fails, which is not the caller_s fault', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script]>()
      .mockRejectedValue(new Error('the endpoint refused the connection'));

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send(script);

    expect(res.status).toBe(500);
  });

  it('answers health checks', async () => {
    const res = await request(appWith(jest.fn())).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
