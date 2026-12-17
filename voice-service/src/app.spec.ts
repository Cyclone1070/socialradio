import request from 'supertest';
import { createApp } from './app';
import { NothingToSpeakError, Script, Track } from './types';

const audio = Buffer.from([0xff, 0xf3, 0x64, 0xc4]);

const script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  turns: [{ speaker: 'Nina', text: 'Hello.' }],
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
    expect(res.headers['x-reporter-voice-id']).toBeUndefined();
    expect(res.headers['x-caller-voice-ids']).toBeUndefined();
    expect(res.body).toEqual(audio);
    expect(synthesize).toHaveBeenCalledWith(script);
  });

  it('returns the chosen reporter voice and caller voices in response headers', async () => {
    const synthesize = jest.fn<Promise<Track>, [Script]>().mockResolvedValue({
      audio,
      seconds: 2.5,
      reporterVoiceId: 'en-GB-LibbyNeural',
      callerVoiceIds: ['en-AU-NatashaNeural'],
    });

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send({
        ...script,
        cast: { reporterVoiceId: null },
      });

    expect(res.status).toBe(200);
    expect(res.headers['x-reporter-voice-id']).toBe('en-GB-LibbyNeural');
    expect(res.headers['x-caller-voice-ids']).toBe('en-AU-NatashaNeural');
    expect(synthesize).toHaveBeenCalledWith({
      ...script,
      cast: { reporterVoiceId: null },
    });
  });

  it('passes a caller-supplied reporter voice through with the request', async () => {
    const synthesize = jest.fn<Promise<Track>, [Script]>().mockResolvedValue({
      audio,
      seconds: 2.5,
      reporterVoiceId: 'en-US-EricNeural',
    });
    const body = { ...script, cast: { reporterVoiceId: 'en-US-EricNeural' } };

    const res = await request(appWith(synthesize))
      .post('/synthesize')
      .send(body);

    expect(res.status).toBe(200);
    expect(synthesize).toHaveBeenCalledWith(body);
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
        turns: [{ speaker: 'Nina', text: 'Hello.' }],
      },
    ],
    ['a turn without text', { ...script, turns: [{ speaker: 'Nina' }] }],
    ['a malformed cast', { ...script, cast: { reporterVoiceId: 42 } }],
    [
      'an empty reporter voice in cast',
      { ...script, cast: { reporterVoiceId: '' } },
    ],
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
