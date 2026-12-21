import request from 'supertest';
import {
  TURN_PACES,
  TURN_STYLES,
  VOCAL_TAGS,
  type Script,
} from '../script/types/script.schema';
import { SCRIPT_SPEAKERS } from '../script/script-validator';
import { createApp } from '../../voice-service/src/app';
import type { SynthesizeRequestContext } from '../../voice-service/src/app';
import {
  TURN_PACES as VOICE_TURN_PACES,
  TURN_STYLES as VOICE_TURN_STYLES,
  VOCAL_TAGS as VOICE_VOCAL_TAGS,
  type Track,
} from '../../voice-service/src/types';
import { loadVoiceCatalog } from '../../voice-service/src/voice-catalog';
import { createVoiceCaster } from '../../voice-service/src/voices';

/**
 * The app and the voice service are separate npm packages, so production
 * source in either does not import the other. This test loads both literal
 * vocabularies and posts accepted/rejected samples to the real voice-service
 * route; it is the only thing that stops the wire mirror from drifting.
 */
describe('the app-to-voice delivery contract', () => {
  const audio = Buffer.from([0xff, 0xf3, 0x64, 0xc4]);

  const script: Script = {
    slotId: 'slot-contract',
    kind: 'call_in',
    storyIds: ['story-contract'],
    outline: 'STEP 1: open. STEP 2: call. STEP 3: answer. STEP 4: close.',
    turns: TURN_STYLES.map((style, index) => ({
      speaker: index % 2 === 0 ? 'Nina' : 'Sam',
      text:
        index === 0
          ? '<laugh> This is the contract probe.'
          : `This is turn ${index + 1}.`,
      delivery: {
        style,
        ...(index === 0
          ? { pace: TURN_PACES[0] }
          : index === 1
            ? { pace: TURN_PACES[1] }
            : {}),
      },
    })),
  };

  const context: SynthesizeRequestContext = {
    channelId: 'channel-contract',
    rotationHints: [],
    deadlineAtEpochMs: 1_900_000_000_000,
  };
  const envelope = (innerScript: unknown = script) => ({
    script: innerScript,
    ...context,
  });
  const authorized = (call: request.Test): request.Test =>
    call.set('authorization', 'Bearer contract-voice-token');

  const appWith = (synthesize: jest.Mock): ReturnType<typeof createApp> =>
    createApp(synthesize, undefined, 'contract-voice-token');

  const synthesize = (): jest.Mock<
    Promise<Track>,
    [Script, SynthesizeRequestContext]
  > =>
    jest
      .fn<Promise<Track>, [Script, SynthesizeRequestContext]>()
      .mockResolvedValue({
        audio,
        seconds: 2.5,
        voiceCast: {
          voiceCatalogVersion: 'contract-catalog',
          assignments: [
            { speaker: 'Nina', voiceId: 'host-nina', rotating: false },
          ],
        },
      });

  it('keeps the voice-service style, pace and vocal-tag mirrors equal to the script vocabulary', () => {
    expect(VOICE_TURN_STYLES).toEqual(TURN_STYLES);
    expect(VOICE_TURN_PACES).toEqual(TURN_PACES);
    expect(VOICE_VOCAL_TAGS).toEqual(VOCAL_TAGS);
  });

  it('carries every turn delivery across the HTTP boundary', async () => {
    const synthesizeMock = synthesize();

    const res = await authorized(
      request(appWith(synthesizeMock)).post('/synthesize'),
    ).send(envelope());

    expect(res.status).toBe(200);
    expect(synthesizeMock).toHaveBeenCalledTimes(1);
    const received = synthesizeMock.mock.calls[0][0];
    expect(received).toEqual(script);
    expect(received.turns[0].delivery).toEqual({
      style: 'warm',
      pace: 'slow',
    });
    expect(received.turns[1].delivery).toEqual({
      style: 'cheerful',
      pace: 'fast',
    });
    expect(received.turns[2].delivery).toEqual({ style: 'excited' });
  });

  it.each([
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
      'a seed on the writer delivery',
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
      'voice, language or seed on a turn',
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
  ])('refuses a body with %s', async (_name, body) => {
    const synthesizeMock = synthesize();

    const res = await authorized(
      request(appWith(synthesizeMock)).post('/synthesize'),
    ).send(envelope(body));

    expect(res.status).toBe(400);
    expect(synthesizeMock).not.toHaveBeenCalled();
  });
});

describe('the script-owner-to-catalogue speaker contract', () => {
  it('assigns exactly the script-owned speakers and no other', () => {
    const catalog = loadVoiceCatalog();
    expect(Object.keys(catalog.assignments).sort()).toEqual(
      [...SCRIPT_SPEAKERS].sort(),
    );
  });

  it('casts every allowed speaker and throws for every unowned speaker name', () => {
    const caster = createVoiceCaster(loadVoiceCatalog());
    for (const speaker of SCRIPT_SPEAKERS) {
      const casting = caster.cast([
        { speaker, text: 'Hello.', delivery: { style: 'warm' } },
      ]);
      expect(casting.voiceFor(speaker)).not.toBe('');
    }

    for (const speaker of ['Station', 'Dave', 'Sarah', 'nina', 'caller']) {
      expect(() =>
        caster.cast([{ speaker, text: 'Hello.', delivery: { style: 'warm' } }]),
      ).toThrow(/no voice assignment/);
    }
  });
});
