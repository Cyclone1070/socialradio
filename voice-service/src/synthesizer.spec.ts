import { measureMp3Seconds } from './mp3';
import { canonicalSpeechWav } from './speech-audio';
import {
  SpeechRenderError,
  type SpeechRenderJob,
  type SpeechRenderResult,
  type SpeechRenderer,
} from './speech-renderer';
import { synthesizeTrack, validateSpeechRenderResult } from './synthesizer';
import { Script, Turn, TurnDelivery } from './types';
import { testVoiceCatalog } from './voice-catalog.fixture';
import { createVoiceCaster } from './voices';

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

function tone(samples = 2400): Buffer {
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    pcm.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * 440 * i) / 24000) * 3000),
      i * 2,
    );
  }
  return canonicalSpeechWav(pcm);
}

function resultFor(job: SpeechRenderJob): SpeechRenderResult {
  return {
    jobId: job.jobId,
    rendererId: 'fake-libra',
    clips: job.turns.map((entry) => ({
      turnId: entry.turnId,
      audio: tone(),
      sampleRate: 24000 as const,
      channels: 1 as const,
    })),
  };
}

function makeRenderer(
  render: (job: SpeechRenderJob) => Promise<SpeechRenderResult> = (job) =>
    Promise.resolve(resultFor(job)),
): {
  renderer: SpeechRenderer;
  render: jest.Mock<Promise<SpeechRenderResult>, [SpeechRenderJob]>;
} {
  const mock = jest.fn<Promise<SpeechRenderResult>, [SpeechRenderJob]>(render);
  return { renderer: { id: 'fake-libra', render: mock }, render: mock };
}

describe('synthesizeTrack', () => {
  it('sends one job for the whole script and returns measured MP3 audio', async () => {
    const script = scriptOf([
      turn('Nina', '<laugh> Welcome back.', { style: 'wry', pace: 'slow' }),
      turn('Sam', 'Glad to be here.'),
    ]);
    const { renderer, render } = makeRenderer();

    const track = await synthesizeTrack(script, renderer, {
      catalog: testVoiceCatalog(),
    });

    expect(render).toHaveBeenCalledTimes(1);
    const job = render.mock.calls[0][0];
    expect(job.turns.map((entry) => entry.text)).toEqual([
      '<laugh> Welcome back.',
      'Glad to be here.',
    ]);
    expect(Object.keys(job.turns[0]).sort()).toEqual([
      'delivery',
      'language',
      'seed',
      'text',
      'turnId',
      'voice',
    ]);
    expect(measureMp3Seconds(track.audio)).toBe(track.seconds);
    expect(track.callerVoiceIds).toBeUndefined();
  });

  it('reports the rotating caller identity and advances it after success', async () => {
    const catalog = testVoiceCatalog();
    const caster = createVoiceCaster(catalog);
    const script = scriptOf([
      turn('Nina', 'We are live.'),
      turn('Caller', 'Hi Nina.'),
      turn('Sam', 'Go ahead.'),
    ]);
    const first = await synthesizeTrack(script, makeRenderer().renderer, {
      catalog,
      caster,
    });
    const second = await synthesizeTrack(script, makeRenderer().renderer, {
      catalog,
      caster,
    });

    expect(first.callerVoiceIds).toEqual(['caller-one']);
    expect(second.callerVoiceIds).toEqual(['caller-two']);
  });

  it('gives overlapping renders different callers during a slow GPU call', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { renderer } = makeRenderer(async (job) => {
      await gate;
      return resultFor(job);
    });
    const catalog = testVoiceCatalog();
    const caster = createVoiceCaster(catalog);
    const script = scriptOf([turn('Caller', 'Hi.')]);
    const first = synthesizeTrack(script, renderer, { catalog, caster });
    const second = synthesizeTrack(script, renderer, { catalog, caster });

    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a.callerVoiceIds).toEqual(['caller-one']);
    expect(b.callerVoiceIds).toEqual(['caller-two']);
  });

  it('does not consume a caller voice when the render fails', async () => {
    const catalog = testVoiceCatalog();
    const caster = createVoiceCaster(catalog);
    const script = scriptOf([turn('Caller', 'Hi.')]);
    const failing: SpeechRenderer = {
      id: 'fake-libra',
      render: () => Promise.reject(new SpeechRenderError('worker down', false)),
    };

    await expect(
      synthesizeTrack(script, failing, { catalog, caster }),
    ).rejects.toThrow('worker down');
    expect(caster.cast(script.turns).voiceFor('Caller')).toBe('caller-one');
  });

  it('does not consume a caller voice when the result is invalid', async () => {
    const catalog = testVoiceCatalog();
    const caster = createVoiceCaster(catalog);
    const script = scriptOf([turn('Caller', 'Hi.')]);
    const { renderer } = makeRenderer((job) => {
      const result = resultFor(job);
      return Promise.resolve({ ...result, clips: result.clips.slice(0, 0) });
    });
    await expect(
      synthesizeTrack(script, renderer, { catalog, caster }),
    ).rejects.toThrow(/omitted clips/);
    expect(caster.cast(script.turns).voiceFor('Caller')).toBe('caller-one');
  });

  it('retries a transient failure with the same job and succeeds', async () => {
    const script = scriptOf([turn('Nina', 'Hello.')]);
    const render = jest
      .fn<Promise<SpeechRenderResult>, [SpeechRenderJob]>()
      .mockRejectedValueOnce(new SpeechRenderError('timeout', true))
      .mockImplementation((job) => Promise.resolve(resultFor(job)));
    const { renderer } = makeRenderer();

    const track = await synthesizeTrack(
      script,
      { ...renderer, render },
      {
        catalog: testVoiceCatalog(),
      },
    );
    expect(render).toHaveBeenCalledTimes(2);
    expect(render.mock.calls[0][0].jobId).toBe(render.mock.calls[1][0].jobId);
    expect(render.mock.calls[0][0]).toBe(render.mock.calls[1][0]);
    expect(track.seconds).toBeGreaterThan(0);
  });

  it('does not retry a non-transient failure', async () => {
    const { renderer, render } = makeRenderer(() =>
      Promise.reject(new SpeechRenderError('bad job', false)),
    );
    await expect(
      synthesizeTrack(scriptOf([turn('Nina', 'Hello.')]), renderer, {
        catalog: testVoiceCatalog(),
      }),
    ).rejects.toThrow('bad job');
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('refuses a script with nothing to speak before calling a renderer', async () => {
    const { renderer, render } = makeRenderer();
    await expect(
      synthesizeTrack(scriptOf([turn('Nina', '[sighs]')]), renderer, {
        catalog: testVoiceCatalog(),
      }),
    ).rejects.toThrow(/no turns/i);
    expect(render).not.toHaveBeenCalled();
  });

  it('logs a job summary and completion at info, full text only at debug', async () => {
    const info = jest.fn<void, [unknown, string?, ...unknown[]]>();
    const debug = jest.fn<void, [unknown, string?, ...unknown[]]>();
    const { renderer, render } = makeRenderer();
    await synthesizeTrack(scriptOf([turn('Nina', 'Hello.')]), renderer, {
      catalog: testVoiceCatalog(),
      logger: { info, debug },
    });

    expect(info).toHaveBeenCalledTimes(2);
    expect(info.mock.calls[0][1]).toBe('Speech render job');
    expect(info.mock.calls[1][1]).toBe('Speech render complete');
    expect(info.mock.calls[0][0]).toMatchObject({
      jobId: render.mock.calls[0][0].jobId,
      turnCount: 1,
      derivedTurnCount: 0,
    });
    expect(info.mock.calls[0][0]).not.toHaveProperty('job');

    expect(debug).toHaveBeenCalledTimes(1);
    const logged = debug.mock.calls[0][0] as { job: SpeechRenderJob };
    expect(logged.job.jobId).toBe(render.mock.calls[0][0].jobId);
    expect(Number.isInteger(logged.job.turns[0].seed)).toBe(true);
  });
});

describe('validateSpeechRenderResult', () => {
  const job = {
    protocolVersion: 1 as const,
    jobId: 'job-1',
    voiceCatalogVersion: 'test',
    turns: [
      {
        turnId: 'turn-0',
        text: 'Hello.',
        language: 'en' as const,
        delivery: { style: 'warm' as const },
        seed: 1,
        voice: { kind: 'direct' as const, performer: 'nina' as const },
      },
      {
        turnId: 'turn-1',
        text: 'Hi.',
        language: 'en' as const,
        delivery: { style: 'warm' as const },
        seed: 2,
        voice: { kind: 'direct' as const, performer: 'sam' as const },
      },
    ],
    output: {
      encoding: 'wav' as const,
      sampleRate: 24000 as const,
      channels: 1 as const,
      sampleFormat: 'pcm_s16le' as const,
    },
  };
  const clip = (
    turnId: string,
    audio = tone(),
  ): SpeechRenderResult['clips'][number] => ({
    turnId,
    audio,
    sampleRate: 24000,
    channels: 1,
  });
  const result = (clips: SpeechRenderResult['clips']): SpeechRenderResult => ({
    jobId: 'job-1',
    rendererId: 'fake-libra',
    clips,
  });

  it('returns clips in job order even when the renderer returns them out of order', () => {
    const validated = validateSpeechRenderResult(
      job,
      'fake-libra',
      result([clip('turn-1'), clip('turn-0')]),
    );
    expect(validated.map((entry) => entry.turnId)).toEqual([
      'turn-0',
      'turn-1',
    ]);
  });

  it.each([
    ['missing', [clip('turn-0')], /omitted clips/],
    [
      'duplicate',
      [clip('turn-0'), clip('turn-0'), clip('turn-1')],
      /duplicate clip/,
    ],
    ['extra', [clip('turn-0'), clip('turn-1'), clip('turn-9')], /extra clip/],
  ])('rejects a %s clip set', (_label, clips, message) => {
    expect(() =>
      validateSpeechRenderResult(job, 'fake-libra', result(clips)),
    ).toThrow(message);
  });

  it('rejects wrong job id, wrong renderer id and non-canonical WAV', () => {
    const clips = [clip('turn-0'), clip('turn-1')];
    expect(() =>
      validateSpeechRenderResult(job, 'fake-libra', {
        ...result(clips),
        jobId: 'other',
      }),
    ).toThrow(/other/);
    expect(() =>
      validateSpeechRenderResult(job, 'fake-libra', {
        ...result(clips),
        rendererId: 'other',
      }),
    ).toThrow(/reported/);

    const stereo = clip('turn-0');
    const wrongRate = Buffer.from(stereo.audio);
    wrongRate.writeUInt32LE(16000, 24);
    expect(() =>
      validateSpeechRenderResult(
        job,
        'fake-libra',
        result([stereo, { ...stereo, turnId: 'turn-1', audio: wrongRate }]),
      ),
    ).toThrow(/24000 Hz/);
  });

  it('rejects a clip that is not WAV or a bare metadata label', () => {
    expect(() =>
      validateSpeechRenderResult(
        job,
        'fake-libra',
        result([
          { ...clip('turn-0'), audio: Buffer.from('not wav') },
          clip('turn-1'),
        ]),
      ),
    ).toThrow(/WAV/);
  });
});
