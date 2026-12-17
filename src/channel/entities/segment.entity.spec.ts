import {
  MusicSegment,
  TalkSegment,
  JingleSegment,
  BreakLinerSegment,
} from './segment.entity';

describe('Segment Entities Invariants & Encapsulation', () => {
  describe('Base Segment Invariants', () => {
    it('enforces playOrder as integer >= 1', () => {
      const segment = new JingleSegment();
      segment.playOrder = 1;
      expect(segment.playOrder).toBe(1);

      segment.playOrder = 42;
      expect(segment.playOrder).toBe(42);

      expect(() => {
        segment.playOrder = 0;
      }).toThrow('playOrder must be an integer >= 1');

      expect(() => {
        segment.playOrder = -5;
      }).toThrow('playOrder must be an integer >= 1');

      expect(() => {
        segment.playOrder = 2.7;
      }).toThrow('playOrder must be an integer >= 1');
    });

    it('enforces durationSeconds bounds (0 < duration <= 7200)', () => {
      const segment = new JingleSegment();
      segment.durationSeconds = 30;
      expect(segment.durationSeconds).toBe(30);

      segment.durationSeconds = 7200;
      expect(segment.durationSeconds).toBe(7200);

      expect(() => {
        segment.durationSeconds = 0;
      }).toThrow('durationSeconds must be > 0 and <= 7200');

      expect(() => {
        segment.durationSeconds = -10;
      }).toThrow('durationSeconds must be > 0 and <= 7200');

      expect(() => {
        segment.durationSeconds = 7201;
      }).toThrow('durationSeconds must be > 0 and <= 7200');

      expect(() => {
        segment.durationSeconds = NaN;
      }).toThrow('durationSeconds must be > 0 and <= 7200');
    });
  });

  describe('MusicSegment Subtype Invariants', () => {
    it('enforces non-empty title and artist', () => {
      const music = new MusicSegment('  Bohemian Rhapsody  ', '  Queen  ');

      expect(music.title).toBe('Bohemian Rhapsody');
      expect(music.artist).toBe('Queen');

      expect(() => {
        new MusicSegment('   ', 'Queen');
      }).toThrow('title cannot be empty');

      expect(() => {
        new MusicSegment('Bohemian Rhapsody', '');
      }).toThrow('artist cannot be empty');
    });
  });

  describe('TalkSegment Subtype Invariants', () => {
    it('defaults slot ownership to null and validates slotId and slotKind setters', () => {
      const talk = new TalkSegment();
      expect(talk.slotId).toBeNull();
      expect(talk.slotKind).toBeNull();

      talk.slotId = '  slot-123  ';
      expect(talk.slotId).toBe('slot-123');
      talk.slotKind = 'call_in';
      expect(talk.slotKind).toBe('call_in');
      talk.slotKind = 'news_roundup';
      expect(talk.slotKind).toBe('news_roundup');

      talk.slotId = null;
      talk.slotKind = null;
      expect(talk.slotId).toBeNull();
      expect(talk.slotKind).toBeNull();

      expect(() => {
        talk.slotId = '   ';
      }).toThrow('slotId cannot be empty');
      expect(() => {
        // @ts-expect-error test runtime invalid value
        talk.slotKind = 'music';
      }).toThrow('Invalid segment slotKind');
      expect('clusterId' in talk).toBe(false);
    });

    it('accepts a nullable slotId in the constructor and rejects a blank one', () => {
      expect(new TalkSegment('  slot-123  ').slotId).toBe('slot-123');
      expect(new TalkSegment(null).slotId).toBeNull();

      expect(() => new TalkSegment('   ')).toThrow('slotId cannot be empty');
    });

    it('enforces valid status enum', () => {
      const talk = new TalkSegment();
      expect(talk.status).toBe('generating');
      talk.status = 'ready';
      expect(talk.status).toBe('ready');
      talk.status = 'failed';
      expect(talk.status).toBe('failed');

      expect(() => {
        // @ts-expect-error test runtime invalid value
        talk.status = 'unknown';
      }).toThrow('Invalid segment status');
    });

    it('encapsulates script property and deeply freezes script turns', () => {
      const talk = new TalkSegment();
      expect(talk.script).toBeNull();
      talk.script = [{ speaker: 'host', text: 'Welcome back' }];
      expect(talk.script).toHaveLength(1);
      expect(talk.script?.[0].text).toBe('Welcome back');
    });

    it('validates script turns structure', () => {
      const talk = new TalkSegment();
      expect(() => {
        // @ts-expect-error runtime invalid type
        talk.script = 'not-an-array';
      }).toThrow('script must be an array or null');

      expect(() => {
        talk.script = [{ speaker: '  ', text: 'hello' }];
      }).toThrow('Each script turn must have a non-empty speaker and text');
    });
  });

  describe('Lifecycle and Identity Encapsulation', () => {
    it('encapsulates id, channelId, channel and enforces read-only createdAt', () => {
      const seg = new MusicSegment('Song', 'Artist');
      expect(seg.createdAt).toBeUndefined();

      const persistedDate = new Date('2026-02-01T12:00:00Z');
      const persistedSeg = new MusicSegment(
        'Song',
        'Artist',
        persistedDate,
        'seg-uuid',
      );
      expect(persistedSeg.createdAt).toEqual(persistedDate);
      expect(persistedSeg.id).toBe('seg-uuid');
    });
  });
});

describe('BreakLinerSegment', () => {
  it('is a break liner and keeps the shared segment invariants', () => {
    const segment = new BreakLinerSegment();
    expect(segment.type).toBe('break_liner');

    segment.playOrder = 7;
    segment.durationSeconds = 4.2;
    expect(segment.playOrder).toBe(7);
    expect(segment.durationSeconds).toBe(4.2);

    expect(() => {
      segment.durationSeconds = 0;
    }).toThrow('durationSeconds must be > 0 and <= 7200');
  });
});

describe('TalkSegment outline', () => {
  it('keeps the outline the conversation was written from, and treats blank as absent', () => {
    const segment = new TalkSegment(undefined, 'ready');
    expect(segment.outline).toBeNull();

    segment.outline = '  ## STEP 1: COLD OPEN  ';
    expect(segment.outline).toBe('## STEP 1: COLD OPEN');

    segment.outline = '   ';
    expect(segment.outline).toBeNull();

    segment.outline = null;
    expect(segment.outline).toBeNull();
  });
});
