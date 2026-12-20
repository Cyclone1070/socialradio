import { Turn, VOCAL_TAGS } from './types';
import {
  CALLER_VOICE_POOL,
  cleanSpokenText,
  createVoiceCaster,
  stripVocalTags,
  voiceForSpeaker,
  DEFAULT_VOICE,
  LIBRA_BASE_VOICE_IDS,
} from './voices';

const turn = (speaker: string, text: string): Turn => ({
  speaker,
  text,
  delivery: { style: 'warm' },
});

describe('voice casting', () => {
  it('maps the locked cast roles to Libra base voice ids', () => {
    expect(voiceForSpeaker('Nina')).toBe('nina');
    expect(voiceForSpeaker('Sam')).toBe('sam');
    expect(voiceForSpeaker('Bob')).toBe('bob');
    expect(voiceForSpeaker('Caller')).toBe(CALLER_VOICE_POOL[0]);
    expect(voiceForSpeaker('Station')).toBe('maya');
    for (const speaker of ['Nina', 'Sam', 'Bob', 'Caller', 'Station']) {
      expect(LIBRA_BASE_VOICE_IDS).toContain(voiceForSpeaker(speaker));
    }
  });

  it('keeps the caller pool in the Libra base ids and wide enough to rotate', () => {
    for (const voice of CALLER_VOICE_POOL) {
      expect(LIBRA_BASE_VOICE_IDS).toContain(voice);
      expect(voice).not.toBe('nina');
      expect(voice).not.toBe('sam');
      expect(voice).not.toBe('bob');
    }
    expect(CALLER_VOICE_POOL.length).toBeGreaterThan(1);
    expect(new Set(CALLER_VOICE_POOL).size).toBe(CALLER_VOICE_POOL.length);
  });

  it('no longer casts the retired Dave and Sarah hosts', () => {
    expect(voiceForSpeaker('Dave')).toBe(DEFAULT_VOICE);
    expect(voiceForSpeaker('Sarah')).toBe(DEFAULT_VOICE);
  });

  it('falls back to the host voice for a speaker nobody cast', () => {
    expect(voiceForSpeaker('UnknownSpeaker')).toBe(DEFAULT_VOICE);
  });
});

describe('VoiceCaster', () => {
  it('rotates caller voices across requests from the approved pool', () => {
    const caster = createVoiceCaster();
    const picked = CALLER_VOICE_POOL.map(() =>
      caster.cast([turn('Caller', 'Hi.')]),
    );

    expect(picked.map((casting) => casting.callerVoiceIds)).toEqual(
      CALLER_VOICE_POOL.map((voice) => [voice]),
    );
    expect(picked.map((casting) => casting.voiceFor('Caller'))).toEqual([
      ...CALLER_VOICE_POOL,
    ]);
    const wrapped = caster.cast([turn('Caller', 'Again.')]);
    expect(wrapped.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
  });

  it('starts the caller rotation at an injectable index', () => {
    const caster = createVoiceCaster(1);
    const casting = caster.cast([turn('Caller', 'Hi.')]);

    expect(casting.callerVoiceIds).toEqual([CALLER_VOICE_POOL[1]]);
  });

  it('keeps one caller voice within a request and does not advance for requests without a Caller', () => {
    const caster = createVoiceCaster();
    const first = caster.cast([turn('Caller', 'One.'), turn('Caller', 'Two.')]);
    const hostsOnly = caster.cast([turn('Nina', 'Welcome.')]);
    const second = caster.cast([turn('Caller', 'Three.')]);

    expect(first.voiceFor('Caller')).toBe(CALLER_VOICE_POOL[0]);
    expect(first.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
    expect(hostsOnly.voiceFor('Nina')).toBe('nina');
    expect(hostsOnly.callerVoiceIds).toEqual([]);
    expect(second.voiceFor('Caller')).toBe(CALLER_VOICE_POOL[1]);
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
