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
});

describe('VoiceCaster rotation', () => {
  it('leaves the caller rotation unchanged until the request commits', () => {
    const caster = createVoiceCaster(testVoiceCatalog());
    const first = caster.cast([turn('Caller', 'Hi.')]);
    expect(first.voiceFor('Caller')).toBe('caller-one');

    const retried = caster.cast([turn('Caller', 'Hi again.')]);
    expect(retried.voiceFor('Caller')).toBe('caller-one');
    retried.commit();

    const second = caster.cast([turn('Caller', 'Next.')]);
    expect(second.voiceFor('Caller')).toBe('caller-two');
    expect(second.callerVoiceIds).toEqual(['caller-two']);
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
