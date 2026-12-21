import { Turn, VOCAL_TAGS } from './types';
import { testVoiceCatalog } from './voice-catalog.fixture';
import { cleanSpokenText, createVoiceCaster, stripVocalTags } from './voices';

const turn = (speaker: string, text: string): Turn => ({
  speaker,
  text,
  delivery: { style: 'warm' },
});

const caster = () => createVoiceCaster(testVoiceCatalog());

describe('catalogue-driven, stateless voice casting', () => {
  it('gives each distinct script speaker its fixed assignment or the pool head', () => {
    const casting = caster().cast([
      turn('Nina', 'Welcome.'),
      turn('Sam', 'Hi.'),
      turn('Bob', 'News.'),
      turn('Caller', 'Hello.'),
    ]);

    expect(casting.voiceCatalogVersion).toBe('test-catalog-v1');
    expect(casting.assignments).toEqual([
      { speaker: 'Nina', voiceId: 'host-nina', rotating: false },
      { speaker: 'Sam', voiceId: 'host-sam', rotating: false },
      { speaker: 'Bob', voiceId: 'host-bob', rotating: false },
      { speaker: 'Caller', voiceId: 'caller-one', rotating: true },
    ]);
    expect(casting.voiceFor('Caller')).toBe('caller-one');
  });

  it('uses the committed predecessor to pick the next caller voice', () => {
    const casting = caster().cast(
      [turn('Caller', 'Hello.')],
      [
        {
          speaker: 'Caller',
          afterVoiceId: 'caller-two',
          afterVoiceCatalogVersion: 'old-or-new-version',
        },
      ],
    );
    expect(casting.voiceFor('Caller')).toBe('caller-three');
  });

  it('wraps after the last pool voice and starts at pool[0] when the old id is gone', () => {
    const wrapped = caster().cast(
      [turn('Caller', 'Hello.')],
      [
        {
          speaker: 'Caller',
          afterVoiceId: 'caller-three',
          afterVoiceCatalogVersion: 'v',
        },
      ],
    );
    expect(wrapped.voiceFor('Caller')).toBe('caller-one');

    const missing = caster().cast(
      [turn('Caller', 'Hello.')],
      [
        {
          speaker: 'Caller',
          afterVoiceId: 'removed-voice',
          afterVoiceCatalogVersion: 'v',
        },
      ],
    );
    expect(missing.voiceFor('Caller')).toBe('caller-one');
  });

  it('uses one caller voice for every caller turn in the script', () => {
    const casting = caster().cast([
      turn('Caller', 'One.'),
      turn('Nina', 'Two.'),
      turn('Caller', 'Three.'),
    ]);
    expect(
      casting.assignments.filter(
        (entry) => entry.speaker === 'Caller' && entry.rotating,
      ),
    ).toEqual([{ speaker: 'Caller', voiceId: 'caller-one', rotating: true }]);
  });

  it('has no default voice: an unassigned or retired speaker is an error', () => {
    expect(() => caster().cast([turn('Station', 'Hi.')])).toThrow(
      /no voice assignment/,
    );
    expect(() => caster().cast([turn('Dave', 'Hi.')])).toThrow(
      /no voice assignment/,
    );
  });

  it('refuses malformed rotation hints', () => {
    expect(() =>
      caster().cast(
        [turn('Caller', 'Hi.')],
        [
          {
            speaker: 'Caller',
            afterVoiceId: null,
            afterVoiceCatalogVersion: null,
          },
          {
            speaker: 'Caller',
            afterVoiceId: null,
            afterVoiceCatalogVersion: null,
          },
        ],
      ),
    ).toThrow(/Duplicate rotation hint/);
    expect(() =>
      caster().cast(
        [turn('Caller', 'Hi.')],
        [
          {
            speaker: 'Caller',
            afterVoiceId: 'caller-one',
            afterVoiceCatalogVersion: null,
          },
        ],
      ),
    ).toThrow(/both predecessor/);
  });

  it('refuses to look up a speaker that was not part of this request', () => {
    const casting = caster().cast([turn('Nina', 'Welcome.')]);
    expect(() => casting.voiceFor('Caller')).toThrow(
      /not cast in this request/,
    );
  });
});

describe('cleanSpokenText', () => {
  it('strips the stage directions a voice would otherwise read out loud', () => {
    expect(cleanSpokenText('[laughs] That was wild (pauses) mate!')).toBe(
      'That was wild mate!',
    );
  });

  it('removes every official vocal tag, including the multi-word ones', () => {
    for (const tag of VOCAL_TAGS) {
      expect(cleanSpokenText(`Hi ${tag} there.`)).toBe('Hi there.');
    }
  });

  it('leaves arbitrary angle-bracket text alone', () => {
    expect(cleanSpokenText('Keep <unknown> and <LAUGH> and 2 < 3 > 1')).toBe(
      'Keep <unknown> and <LAUGH> and 2 < 3 > 1',
    );
    expect(stripVocalTags('A <laughing> B <heavy  breath> C')).toBe(
      'A <laughing> B <heavy  breath> C',
    );
  });
});

describe('stripVocalTags', () => {
  it('removes exact tag literals only', () => {
    expect(stripVocalTags('<laugh>Hello <heavy breath>world')).toBe(
      'Hello world',
    );
    expect(stripVocalTags('<shout>')).toBe('');
    expect(stripVocalTags('<SHOUT> nope')).toBe('<SHOUT> nope');
  });
});
