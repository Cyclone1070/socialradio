import {
  CALLER_VOICE_POOL,
  REPORTER_VOICE_POOL,
  cleanSpokenText,
  createVoiceCaster,
  voiceForSpeaker,
  DEFAULT_VOICE,
} from './voices';

describe('voice casting', () => {
  it('maps the locked cast roles to English placeholder voices', () => {
    expect(voiceForSpeaker('Nina')).toBe('en-US-JennyNeural');
    expect(voiceForSpeaker('Sam')).toBe('en-US-GuyNeural');
    expect(voiceForSpeaker('Bob')).toBe('en-US-ChristopherNeural');
    expect(voiceForSpeaker('Caller')).toBe(CALLER_VOICE_POOL[0]);
    expect(voiceForSpeaker('Reporter')).toBe(REPORTER_VOICE_POOL[0]);
    // The station's own voice: someone who was never in the room, so a break
    // announcement does not sound like the host who just said goodbye.
    expect(voiceForSpeaker('Station')).toBe('en-GB-SoniaNeural');
  });

  it('keeps approved caller and reporter pools English and wide enough to rotate', () => {
    for (const voice of [...CALLER_VOICE_POOL, ...REPORTER_VOICE_POOL]) {
      expect(voice).toMatch(/^en-/);
    }
    expect(CALLER_VOICE_POOL.length).toBeGreaterThan(1);
    expect(REPORTER_VOICE_POOL.length).toBeGreaterThan(0);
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
      caster.cast([{ speaker: 'Caller', text: 'Hi.' }]),
    );

    expect(picked.map((casting) => casting.callerVoiceIds)).toEqual(
      CALLER_VOICE_POOL.map((voice) => [voice]),
    );
    expect(picked.map((casting) => casting.voiceFor('Caller'))).toEqual([
      ...CALLER_VOICE_POOL,
    ]);
    const wrapped = caster.cast([{ speaker: 'Caller', text: 'Again.' }]);
    expect(wrapped.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
  });

  it('starts the caller rotation at an injectable index', () => {
    const caster = createVoiceCaster(1);
    const casting = caster.cast([{ speaker: 'Caller', text: 'Hi.' }]);

    expect(casting.callerVoiceIds).toEqual([CALLER_VOICE_POOL[1]]);
  });

  it('keeps one caller voice within a request and does not advance for requests without a Caller', () => {
    const caster = createVoiceCaster();
    const first = caster.cast([
      { speaker: 'Caller', text: 'One.' },
      { speaker: 'Caller', text: 'Two.' },
    ]);
    const hostsOnly = caster.cast([{ speaker: 'Nina', text: 'Welcome.' }]);
    const second = caster.cast([{ speaker: 'Caller', text: 'Three.' }]);

    expect(first.voiceFor('Caller')).toBe(CALLER_VOICE_POOL[0]);
    expect(first.callerVoiceIds).toEqual([CALLER_VOICE_POOL[0]]);
    expect(hostsOnly.voiceFor('Nina')).toBe('en-US-JennyNeural');
    expect(hostsOnly.callerVoiceIds).toEqual([]);
    expect(second.voiceFor('Caller')).toBe(CALLER_VOICE_POOL[1]);
  });

  it('honors a caller-supplied reporter voice', () => {
    const caster = createVoiceCaster();
    const casting = caster.cast(
      [{ speaker: 'Reporter', text: 'Live from the scene.' }],
      { reporterVoiceId: 'en-US-EricNeural' },
    );

    expect(casting.reporterVoiceId).toBe('en-US-EricNeural');
    expect(casting.voiceFor('Reporter')).toBe('en-US-EricNeural');
  });

  it('chooses a reporter voice from the approved pool when none is supplied or it is null', () => {
    const caster = createVoiceCaster();
    const absent = caster.cast([{ speaker: 'Reporter', text: 'Live.' }]);
    const nullVoice = caster.cast([{ speaker: 'Reporter', text: 'Live.' }], {
      reporterVoiceId: null,
    });

    expect(REPORTER_VOICE_POOL).toContain(absent.reporterVoiceId);
    expect(absent.voiceFor('Reporter')).toBe(absent.reporterVoiceId);
    expect(nullVoice.reporterVoiceId).toBe(absent.reporterVoiceId);
  });

  it('does not assign a reporter voice when no Reporter speaks', () => {
    const caster = createVoiceCaster();
    const casting = caster.cast([{ speaker: 'Nina', text: 'Welcome.' }], {
      reporterVoiceId: 'en-US-EricNeural',
    });

    expect(casting.reporterVoiceId).toBeUndefined();
  });
});

describe('cleanSpokenText', () => {
  it('strips the stage directions a voice would otherwise read out loud', () => {
    expect(cleanSpokenText('[laughs] That was wild (pauses) mate!')).toBe(
      'That was wild mate!',
    );
  });
});
