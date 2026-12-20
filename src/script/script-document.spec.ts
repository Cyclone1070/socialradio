import * as fc from 'fast-check';
import {
  SCRIPT_DOCUMENT_VERSION,
  InvalidStoredScriptError,
  decodeStoredScript,
  encodeScript,
} from './script-document';
import type { Script, ScriptTurn } from './types/script.types';
import { TURN_PACES, TURN_STYLES } from './types/script.schema';

function turns(): ScriptTurn[] {
  return [
    { speaker: 'Nina', text: 'Hello.', delivery: { style: 'warm' } },
    { speaker: 'Sam', text: 'Hi.', delivery: { style: 'cheerful' } },
    {
      speaker: 'Caller',
      text: 'Thanks for hearing me.',
      delivery: { style: 'tender' },
    },
    { speaker: 'Nina', text: 'Of course.', delivery: { style: 'calm' } },
    { speaker: 'Sam', text: 'Goodbye.', delivery: { style: 'serious' } },
  ];
}

const script: Script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  outline: 'STEP 1\nSTEP 2\nSTEP 3\nSTEP 4',
  turns: turns(),
};

describe('script document codec', () => {
  it('encodes the accepted script as version 2 and decodes the same document', () => {
    expect(SCRIPT_DOCUMENT_VERSION).toBe(2);
    const encoded = encodeScript(script);
    expect(encoded).toEqual({ ...script, version: 2 });
    expect(decodeStoredScript(encoded)).toEqual(encoded);
  });

  it('rejects an old bare array shape and an unknown version', () => {
    expect(() => decodeStoredScript(script.turns)).toThrow(
      InvalidStoredScriptError,
    );
    expect(() => decodeStoredScript({ ...script, version: 1 })).toThrow(
      InvalidStoredScriptError,
    );
    expect(() =>
      decodeStoredScript({ ...script, version: 2, extra: true }),
    ).toThrow(InvalidStoredScriptError);
  });

  it('re-applies the request-independent invariants when reading', () => {
    const encoded = encodeScript(script);
    const missingSpeaker = {
      ...encoded,
      turns: encoded.turns.filter((turn) => turn.speaker !== 'Caller'),
    };
    expect(() => decodeStoredScript(missingSpeaker)).toThrow(
      InvalidStoredScriptError,
    );
    const badTag = {
      ...encoded,
      turns: encoded.turns.map((turn, index) =>
        index === 0 ? { ...turn, text: 'Hello <not-a-tag>.' } : turn,
      ),
    };
    expect(() => decodeStoredScript(badTag)).toThrow(InvalidStoredScriptError);
    const badCast = {
      ...encoded,
      turns: encoded.turns.map((turn, index) =>
        index === 0 ? { ...turn, speaker: 'Dave' } : turn,
      ),
    };
    expect(() => decodeStoredScript(badCast)).toThrow(InvalidStoredScriptError);
  });

  it('rejects impossible shapes at the document boundary', () => {
    const encoded = encodeScript(script);
    expect(() => decodeStoredScript({ ...encoded, outline: null })).toThrow(
      InvalidStoredScriptError,
    );
    expect(() => decodeStoredScript({ ...encoded, storyIds: [] })).toThrow(
      InvalidStoredScriptError,
    );
    expect(() =>
      decodeStoredScript({ ...encoded, turns: encoded.turns.slice(0, 4) }),
    ).toThrow(InvalidStoredScriptError);
    const missingDelivery = {
      ...encoded,
      turns: encoded.turns.map((turn) => ({
        speaker: turn.speaker,
        text: turn.text,
      })),
    };
    expect(() => decodeStoredScript(missingDelivery)).toThrow(
      InvalidStoredScriptError,
    );
  });
});

describe('script document codec properties', () => {
  const deliveryArbitrary = fc.oneof(
    fc.record({ style: fc.constantFrom(...TURN_STYLES) }),
    fc.record({
      style: fc.constantFrom(...TURN_STYLES),
      pace: fc.constantFrom(...TURN_PACES),
    }),
  );
  const textArbitrary = fc
    .string({ minLength: 1, maxLength: 40 })
    .filter((text) => text.trim() === text && !/[<>]/.test(text));
  const turnFor = (speaker: string) =>
    fc.record({
      speaker: fc.constant(speaker),
      text: textArbitrary,
      delivery: deliveryArbitrary,
    });
  const extraCallInTurn = fc.oneof(
    turnFor('Nina'),
    turnFor('Sam'),
    turnFor('Caller'),
  );
  const callInScriptArbitrary = fc
    .tuple(
      turnFor('Nina'),
      turnFor('Sam'),
      turnFor('Caller'),
      fc.array(extraCallInTurn, { minLength: 2, maxLength: 4 }),
    )
    .map(([nina, sam, caller, extra]) => ({
      slotId: 'slot-property',
      kind: 'call_in' as const,
      storyIds: ['story-property'],
      outline:
        '## STEP 1: OPEN\n## STEP 2: CALL\n## STEP 3: TALK\n## STEP 4: CLOSE',
      turns: [nina, sam, caller, ...extra],
    }));
  const newsTurnsArbitrary = fc.array(turnFor('Bob'), {
    minLength: 5,
    maxLength: 8,
  });
  const newsScriptArbitrary = newsTurnsArbitrary.map((turns) => ({
    slotId: 'slot-property',
    kind: 'news_roundup' as const,
    storyIds: ['story-property'],
    outline: null,
    turns,
  }));
  const scriptArbitrary = fc.oneof(callInScriptArbitrary, newsScriptArbitrary);

  it('round-trips any valid script through encode and decode', () => {
    fc.assert(
      fc.property(scriptArbitrary, (script) => {
        const encoded = encodeScript(script);
        expect(decodeStoredScript(encoded)).toEqual(encoded);
        expect(encoded.version).toBe(SCRIPT_DOCUMENT_VERSION);
      }),
      { numRuns: 100 },
    );
  });
});
