import {
  MusicSegment,
  TalkSegment,
  JingleSegment,
  BreakLinerSegment,
} from './segment.entity';
import {
  InvalidStoredScriptError,
  encodeScript,
} from '../../script/script-document';
import type { Script } from '../../script/types/script.types';

const sampleScript: Script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  outline:
    '## STEP 1: OPEN\n## STEP 2: CALL\n## STEP 3: TALK\n## STEP 4: CLOSE',
  turns: [
    { speaker: 'Nina', text: 'Hello there.', delivery: { style: 'warm' } },
    { speaker: 'Sam', text: 'Hi there.', delivery: { style: 'cheerful' } },
    {
      speaker: 'Caller',
      text: 'This is my story.',
      delivery: { style: 'tender' },
    },
    {
      speaker: 'Nina',
      text: 'Thanks for sharing.',
      delivery: { style: 'calm' },
    },
    { speaker: 'Sam', text: 'Goodbye.', delivery: { style: 'serious' } },
  ],
};

function storedScript() {
  return encodeScript(sampleScript);
}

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

    it('stores a versioned script document and returns a fresh decoded copy on every read', () => {
      const talk = new TalkSegment();
      expect(talk.script).toBeNull();
      const document = storedScript();
      talk.script = document;
      expect(talk.script).toEqual(document);
      expect(talk.script.version).toBe(2);
      expect(talk.script.outline).toContain('STEP 1');
      expect('outline' in talk).toBe(false);

      talk.script.turns[0].text = 'Changed in the caller';
      expect(talk.script.turns[0].text).toBe('Hello there.');
    });

    it('refuses the old bare turn array and a malformed document at the setter boundary', () => {
      const talk = new TalkSegment();
      expect(() => {
        // @ts-expect-error old storage shape must not be accepted
        talk.script = [{ speaker: 'Nina', text: 'Welcome back' }];
      }).toThrow(InvalidStoredScriptError);
      expect(() => {
        talk.script = {
          ...storedScript(),
          turns: storedScript().turns.filter(
            (turn) => turn.speaker !== 'Caller',
          ),
        };
      }).toThrow(InvalidStoredScriptError);
      expect(() => {
        talk.script = {
          ...storedScript(),
          turns: storedScript().turns.map((turn) => ({
            speaker: turn.speaker,
            text: turn.text,
          })),
        } as never;
      }).toThrow(InvalidStoredScriptError);
    });

    it('throws at read time when a stored row is corrupt', () => {
      const talk = new TalkSegment();
      Object.assign(talk, {
        _script: {
          ...storedScript(),
          turns: storedScript().turns.slice(0, 4),
        },
      });
      expect(() => talk.script).toThrow(InvalidStoredScriptError);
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
