import { buildSpeechJob, seedForTurn, type TurnSeedInput } from './speech-plan';
import { testVoiceCatalog } from './voice-catalog.fixture';
import { createVoiceCaster } from './voices';
import { Script, Turn, TurnDelivery } from './types';
import type { SpeechRenderJob } from './speech-renderer';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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

const plan = (script: Script) => {
  const catalog = testVoiceCatalog();
  const casting = createVoiceCaster(catalog).cast(script.turns);
  return { catalog, casting, job: buildSpeechJob(script, catalog, casting) };
};

describe('buildSpeechJob', () => {
  it('plans every spoken turn once, preserving order, text, delivery and seed', () => {
    const script = scriptOf([
      turn('Nina', '<laugh> Welcome back.', { style: 'wry', pace: 'slow' }),
      turn('Sam', 'Glad to be here.', { style: 'warm' }),
    ]);
    const { job } = plan(script);

    expect(job.protocolVersion).toBe(1);
    expect(job.voiceCatalogVersion).toBe('test-catalog-v1');
    expect(job.turns.map((entry) => entry.turnId)).toEqual([
      'turn-0',
      'turn-1',
    ]);
    expect(job.turns[0]).toMatchObject({
      text: '<laugh> Welcome back.',
      language: 'en',
      delivery: { style: 'wry', pace: 'slow' },
      voice: { kind: 'direct', performer: 'nina' },
      seed: seedForTurn({
        kind: 'call_in',
        slotId: 'slot-1',
        turnIndex: 0,
        speaker: 'Nina',
        text: '<laugh> Welcome back.',
        delivery: { style: 'wry', pace: 'slow' },
      }),
    });
    expect(job.turns[1]).toMatchObject({
      text: 'Glad to be here.',
      delivery: { style: 'warm' },
      voice: { kind: 'direct', performer: 'sam' },
    });
    expect('pace' in job.turns[1].delivery).toBe(false);
    expect(job.output).toEqual({
      encoding: 'wav',
      sampleRate: 24000,
      channels: 1,
      sampleFormat: 'pcm_s16le',
    });
  });

  it('drops stage-direction-only turns but keeps their original turn position', () => {
    const { job } = plan(
      scriptOf([turn('Nina', '<long pause>'), turn('Sam', 'Still here.')]),
    );
    expect(job.turns.map((entry) => entry.text)).toEqual(['Still here.']);
    expect(job.turns[0].turnId).toBe('turn-1');
    expect(job.turns[0].seed).toBe(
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

  it('refuses a script with nothing to speak instead of making silence', () => {
    expect(() => plan(scriptOf([turn('Nina', '[sighs]')]))).toThrow(
      /no turns/i,
    );
  });

  it('resolves Caller through its catalogue recipe and keeps speaker names out of the job', () => {
    const { job } = plan(scriptOf([turn('Caller', 'Hi Nina.')]));
    expect(job.turns[0].voice).toEqual({
      kind: 'derived',
      performer: 'nina',
      target: 'sofia',
      reference: { id: 'reference-sofia', sha256: 'a'.repeat(64) },
      fxChain: 'telephone-band',
      tau: 0.3,
    });
    const wire = JSON.stringify(job);
    expect(wire).not.toContain('Caller');
    expect(wire).not.toContain('speaker');
  });

  it('makes the same job id for identical input and a new one when content or catalogue changes', () => {
    const script = scriptOf([turn('Nina', 'Welcome back.')]);
    const first = plan(script).job;
    expect(plan(script).job.jobId).toBe(first.jobId);
    expect(plan(scriptOf([turn('Nina', 'Welcome back!')])).job.jobId).not.toBe(
      first.jobId,
    );

    const otherCatalog = testVoiceCatalog();
    otherCatalog.version = 'test-catalog-v2';
    expect(
      buildSpeechJob(
        script,
        otherCatalog,
        createVoiceCaster(otherCatalog).cast(script.turns),
      ).jobId,
    ).not.toBe(first.jobId);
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

describe('the shared TypeScript/Python speech job fixture', () => {
  it('is exactly the job the real planner emits', () => {
    const golden = JSON.parse(
      readFileSync(
        join(
          __dirname,
          '..',
          '..',
          'tts',
          'renderer',
          'fixtures',
          'speech-render-job.golden.json',
        ),
        'utf8',
      ),
    ) as SpeechRenderJob;
    const catalog = testVoiceCatalog();
    catalog.version = 'golden-catalog-v1';
    const script = scriptOf([
      turn('Nina', '<laugh> Welcome back.', { style: 'wry', pace: 'slow' }),
      turn('Caller', 'Hi Nina.'),
    ]);
    script.slotId = 'slot-golden';
    script.storyIds = ['story-golden'];
    const casting = createVoiceCaster(catalog).cast(script.turns);
    expect(buildSpeechJob(script, catalog, casting)).toEqual(golden);
  });
});
