import request from 'supertest';
import { createApp, type SynthesizeRequestContext } from './app';
import {
  NothingToSpeakError,
  Script,
  TURN_PACES,
  TURN_STYLES,
  Track,
} from './types';

const audio = Buffer.from([0xff, 0xf3, 0x64, 0xc4]);
const TOKEN = 'test-voice-service-token';
const AUTHORIZATION = `Bearer ${TOKEN}`;
const voiceCast = {
  voiceCatalogVersion: 'sha256:test',
  assignments: [{ speaker: 'Nina', voiceId: 'nina', rotating: false }],
};
const okTrack: Track = { audio, seconds: 2.5, voiceCast };

const script: Script = {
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

const context: SynthesizeRequestContext = {
  channelId: 'channel-1',
  rotationHints: [],
  deadlineAtEpochMs: 1_900_000_000_000,
};

type Synthesize = (
  script: Script,
  context: SynthesizeRequestContext,
) => Promise<Track>;

const envelope = (
  innerScript: unknown = script,
  overrides: Partial<SynthesizeRequestContext> = {},
): Record<string, unknown> => ({
  script: innerScript,
  ...context,
  ...overrides,
});

describe('the voice service HTTP surface', () => {
  const appWith = (synthesize: Synthesize) =>
    createApp(synthesize, undefined, TOKEN);
  const synthesizeMock = (millions: Partial<Track> = {}) =>
    jest
      .fn<Promise<Track>, [Script, SynthesizeRequestContext]>()
      .mockResolvedValue({
        ...okTrack,
        ...millions,
      });

  it('answers an authenticated envelope with audio, length and the typed cast', async () => {
    const synthesize = synthesizeMock();
    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope());

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('audio/mpeg');
    expect(res.headers['x-duration-seconds']).toBe('2.5');
    expect(JSON.parse(res.headers['x-voice-cast'])).toEqual(voiceCast);
    expect(res.headers['x-caller-voice-ids']).toBeUndefined();
    expect(res.body).toEqual(audio);
    expect(synthesize).toHaveBeenCalledWith(script, context);
  });

  it('rejects a missing or wrong service token before parsing or working', async () => {
    const synthesize = synthesizeMock();
    const missing = await request(appWith(synthesize))
      .post('/synthesize')
      .send(envelope());
    expect(missing.status).toBe(401);
    const wrong = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', 'Bearer wrong')
      .send(envelope());
    expect(wrong.status).toBe(401);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('refuses a missing token at construction, not on a paid request', () => {
    expect(() =>
      createApp(synthesizeMock() as unknown as Synthesize, undefined, ''),
    ).toThrow(/VOICE_SERVICE_TOKEN is required/);
  });

  it('carries every turn delivery and the channel context across the HTTP boundary', async () => {
    const synthesize = synthesizeMock();
    const changed = {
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
    };
    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope(changed, { channelId: 'channel-7' }));

    expect(res.status).toBe(200);
    expect(synthesize).toHaveBeenCalledWith(changed, {
      ...context,
      channelId: 'channel-7',
    });
  });

  it('accepts every style and both paces, and an optional pace', async () => {
    const synthesize = synthesizeMock();
    const varied = {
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
    };

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope(varied));

    expect(res.status).toBe(200);
    expect(synthesize).toHaveBeenCalledTimes(1);
  });

  it('accepts the null outline of a news script', async () => {
    const synthesize = synthesizeMock();
    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope({ ...script, kind: 'news_roundup', outline: null }));

    expect(res.status).toBe(200);
  });

  it.each([
    ['missing channel', { ...envelope(), channelId: undefined }],
    ['empty channel', { ...envelope(), channelId: '' }],
    ['missing deadline', { ...envelope(), deadlineAtEpochMs: undefined }],
    ['zero deadline', { ...envelope(), deadlineAtEpochMs: 0 }],
    ['extra envelope field', { ...envelope(), extra: true }],
    [
      'rotation hint with only voice',
      {
        ...envelope(),
        rotationHints: [
          {
            speaker: 'Caller',
            afterVoiceId: 'x',
            afterVoiceCatalogVersion: null,
          },
        ],
      },
    ],
  ])('refuses an invalid envelope: %s', async (_name, body) => {
    const synthesize = synthesizeMock();
    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(body);
    expect(res.status).toBe(400);
    expect(synthesize).not.toHaveBeenCalled();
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
          { speaker: 'Nina', text: 'Hello.', delivery: { style: 'warm' } },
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
      { ...script, turns: [{ speaker: 'Nina', text: 'Hello.', delivery: {} }] },
    ],
    [
      'a style outside the twelve',
      {
        ...script,
        turns: [
          { speaker: 'Nina', text: 'Hello.', delivery: { style: 'neutral' } },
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
      'a writer-supplied voice on a turn',
      {
        ...script,
        turns: [
          {
            speaker: 'Nina',
            text: 'Hello.',
            delivery: { style: 'warm' },
            voice: 'nina',
          },
        ],
      },
    ],
    ['an unknown script field', { ...script, extra: true }],
  ])('refuses a body whose script is invalid: %s', async (_name, body) => {
    const synthesize = synthesizeMock();
    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope(body));

    expect(res.status).toBe(400);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('answers 400 when the script has nothing to speak', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script, SynthesizeRequestContext]>()
      .mockRejectedValue(
        new NothingToSpeakError('script has no turns to speak'),
      );

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope({ ...script, turns: [] }));

    expect(res.status).toBe(400);
  });

  it('answers 500 when the engine fails', async () => {
    const synthesize = jest
      .fn<Promise<Track>, [Script, SynthesizeRequestContext]>()
      .mockRejectedValue(new Error('the endpoint refused the connection'));

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .set('authorization', AUTHORIZATION)
      .send(envelope());

    expect(res.status).toBe(500);
  });

  it('answers health checks without authentication', async () => {
    const res = await request(appWith(jest.fn())).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
