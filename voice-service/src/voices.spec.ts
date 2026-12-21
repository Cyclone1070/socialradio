import { Turn, VOCAL_TAGS } from './types';
import { testVoiceCatalog } from './voice-catalog.fixture';
import { cleanSpokenText, createVoiceCaster, stripVocalTags } from './voices';

const turn = (speaker: string, text: string): Turn => ({
  speaker,
  text,
  delivery: { style: 'warm' },
});

describe('catalogue-driven voice casting', () => {
  it('gives each script speaker the voice assigned by its fixed slot', () => {
    const casting = createVoiceCaster(testVoiceCatalog()).cast([
      turn('Nina', 'Welcome.'),
      turn('Sam', 'Hi.'),
      turn('Bob', 'News.'),
    ]);
    expect(casting.voiceFor('Nina')).toBe('host-nina');
    expect(casting.voiceFor('Sam')).toBe('host-sam');
    expect(casting.voiceFor('Bob')).toBe('host-bob');
    expect(casting.callerVoiceIds).toEqual([]);
  });

  it('has no default voice: an unassigned or retired speaker is an error', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    expect(() => caster.cast([turn('Station', 'Hi.')])).toThrow(
      /no voice assignment/,
    );
    expect(() => caster.cast([turn('Dave', 'Hi.')])).toThrow(
      /no voice assignment/,
    );
  });

  it('does not leak a caller reservation when a later speaker fails the cast', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    expect(() =>
      caster.cast([turn('Caller', 'Hi.'), turn('Nobody', 'Unknown.')]),
    ).toThrow(/no voice assignment/);
    expect(caster.cast([turn('Caller', 'Hi.')]).voiceFor('Caller')).toBe(
      'caller-one',
    );
  });
});

describe('VoiceCaster rotation', () => {
  it('reserves distinct voices for overlapping requests', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    const first = caster.cast([turn('Caller', 'Hi.')]);
    expect(first.voiceFor('Caller')).toBe('caller-one');
    const overlapping = caster.cast([turn('Caller', 'Hi again.')]);
    expect(overlapping.voiceFor('Caller')).toBe('caller-two');

    // Out-of-order completion must not rewind to caller-two.
    overlapping.commit();
    first.commit();
    expect(caster.cast([turn('Caller', 'Next.')]).voiceFor('Caller')).toBe(
      'caller-three',
    );
  });

  it('recycles a failed reservation only when no later request committed', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    const failed = caster.cast([turn('Caller', 'Hi.')]);
    failed.abort();
    expect(caster.cast([turn('Caller', 'Retry.')]).voiceFor('Caller')).toBe(
      'caller-one',
    );

    const nextCaster = createVoiceCaster(testVoiceCatalog());
    const older = nextCaster.cast([turn('Caller', 'Old.')]);
    const later = nextCaster.cast([turn('Caller', 'Later.')]);
    later.commit();
    older.abort();
    expect(nextCaster.cast([turn('Caller', 'Next.')]).voiceFor('Caller')).toBe(
      'caller-three',
    );
  });

  it('uses one caller voice within a request and wraps after the whole pool', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    const picked: string[] = [];
    for (let i = 0; i < 4; i++) {
      const casting = caster.cast([
        turn('Caller', 'One.'),
        turn('Caller', 'Two.'),
      ]);
      picked.push(casting.voiceFor('Caller'));
      expect(casting.callerVoiceIds).toEqual([casting.voiceFor('Caller')]);
      casting.commit();
    }
    expect(picked).toEqual([
      'caller-one',
      'caller-two',
      'caller-three',
      'caller-one',
    ]);
  });

  it('does not advance the caller rotation for a request with no Caller', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    const first = caster.cast([turn('Caller', 'One.')]);
    first.commit();
    const hostsOnly = caster.cast([turn('Nina', 'Welcome.')]);
    hostsOnly.commit();
    const second = caster.cast([turn('Caller', 'Two.')]);
    expect(second.voiceFor('Caller')).toBe('caller-two');
  });

  it('starts at an injectable rotation index', () => {
    const caster = createVoiceCaster(testVoiceCatalog(), 1);
    expect(caster.cast([turn('Caller', 'Hi.')]).voiceFor('Caller')).toBe(
      'caller-two',
    );
  });

  it('refuses to cast a speaker that was not part of this request', () => {
    const casting = createVoiceCaster(testVoiceCatalog()).cast([
      turn('Nina', 'Welcome.'),
    ]);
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
