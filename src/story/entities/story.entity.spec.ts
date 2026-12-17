import { Story } from './story.entity';

const when = new Date('2026-12-17T10:00:00.000Z');

describe('Story entity', () => {
  it('starts with the LLD defaults for versions, gate, holds and trace fields', () => {
    const story = new Story();
    expect(story.id).toBeUndefined();
    expect(story.materialVersion).toBe(1);
    expect(story.gatedVersion).toBe(0);
    expect(story.gateAttempts).toBe(0);
    expect(story.qualityScore).toBeNull();
    expect(story.qualityVerdict).toBeNull();
    expect(story.qualityReason).toBeNull();
    expect(story.qualityReasonCodes).toBeNull();
    expect(story.reporterSuitable).toBe(false);
    expect(story.gatePromptVersion).toBeNull();
    expect(story.gatedAt).toBeNull();
    expect(story.parkedReason).toBeNull();
    expect(story.heldBySlotId).toBeNull();
    expect(story.heldByClaimId).toBeNull();
    expect(story.heldAt).toBeNull();
    expect(story.reporterPiece).toBe(false);
    expect(story.airedSegmentId).toBeNull();
    expect(story.airedAt).toBeNull();
    expect(story.cooldownUntil).toBeNull();
    expect(story.scriptRejectionCount).toBe(0);
    expect(story.createdAt).toBeUndefined();
    expect(story.updatedAt).toBeUndefined();
  });

  it('constructs identity fields and trims required text and ids', () => {
    const created = new Date('2026-12-17T08:00:00.000Z');
    const updated = new Date('2026-12-17T09:00:00.000Z');
    const story = new Story(
      '  channel-1  ',
      'call_in',
      'open',
      '  A real problem  ',
      when,
      'story-1',
      created,
      updated,
    );

    expect(story.id).toBe('story-1');
    expect(story.channelId).toBe('channel-1');
    expect(story.kind).toBe('call_in');
    expect(story.status).toBe('open');
    expect(story.title).toBe('A real problem');
    expect(story.useByAt).toEqual(when);
    expect(story.createdAt).toEqual(created);
    expect(story.updatedAt).toEqual(updated);

    story.title = '  Another title  ';
    expect(story.title).toBe('Another title');
    expect(() => {
      story.channelId = '   ';
    }).toThrow('Story channelId cannot be empty');
  });

  it('accepts every declared kind and status and rejects unknown values', () => {
    const story = new Story('channel-1', 'call_in', 'open');
    for (const kind of ['call_in', 'news_roundup'] as const) {
      story.kind = kind;
      expect(story.kind).toBe(kind);
    }
    for (const status of [
      'open',
      'approved',
      'parked',
      'held',
      'aired',
    ] as const) {
      story.status = status;
      expect(story.status).toBe(status);
    }
    expect(() => {
      story.kind = 'segment' as never;
    }).toThrow('Invalid story kind');
    expect(() => {
      story.status = 'deleted' as never;
    }).toThrow('Invalid story status');
  });

  it('validates versions, gate attempts, rejection count and quality fields', () => {
    const story = new Story();
    story.materialVersion = 3;
    story.gatedVersion = 2;
    story.gateAttempts = 4;
    story.scriptRejectionCount = 2;
    expect(story.materialVersion).toBe(3);
    expect(story.gatedVersion).toBe(2);
    expect(story.gateAttempts).toBe(4);
    expect(story.scriptRejectionCount).toBe(2);

    for (const bad of [0, -1, 1.5]) {
      expect(() => {
        story.materialVersion = bad;
      }).toThrow('materialVersion must be an integer >= 1');
    }
    for (const bad of [-1, 1.5]) {
      expect(() => {
        story.gatedVersion = bad;
      }).toThrow('gatedVersion must be an integer >= 0');
      expect(() => {
        story.materialVersion = bad;
      }).toThrow();
    }
    for (const bad of [-1, 1.5]) {
      expect(() => {
        story.gateAttempts = bad;
      }).toThrow('gateAttempts must be an integer >= 0');
      expect(() => {
        story.scriptRejectionCount = bad;
      }).toThrow('scriptRejectionCount must be an integer >= 0');
    }

    story.qualityScore = 0;
    expect(story.qualityScore).toBe(0);
    story.qualityScore = 100;
    expect(story.qualityScore).toBe(100);
    story.qualityScore = null;
    expect(story.qualityScore).toBeNull();
    for (const bad of [-1, 101, 60.5]) {
      expect(() => {
        story.qualityScore = bad;
      }).toThrow('qualityScore must be an integer between 0 and 100 or null');
    }

    story.qualityVerdict = 'good';
    story.qualityVerdict = 'bad';
    story.qualityVerdict = null;
    expect(story.qualityVerdict).toBeNull();
    expect(() => {
      story.qualityVerdict = 'maybe' as never;
    }).toThrow('Invalid story quality verdict');

    story.qualityReason = '  Concrete dilemma  ';
    expect(story.qualityReason).toBe('Concrete dilemma');
    story.qualityReason = '   ';
    expect(story.qualityReason).toBeNull();
    story.qualityReason = null;
    expect(story.qualityReason).toBeNull();

    story.qualityReasonCodes = ['clear_stakes', 'concrete_details'];
    expect(story.qualityReasonCodes).toEqual([
      'clear_stakes',
      'concrete_details',
    ]);
    expect(() => {
      story.qualityReasonCodes = ['made_up' as never];
    }).toThrow('Invalid story gate reason code');
    story.qualityReasonCodes = null;
    expect(story.qualityReasonCodes).toBeNull();
  });

  it('clones the JSON reason-code array and never exposes a mutable copy', () => {
    const story = new Story();
    const codes = ['clear_stakes'] as ('clear_stakes' | 'recent')[];
    story.qualityReasonCodes = codes;
    codes.push('recent');
    expect(story.qualityReasonCodes).toEqual(['clear_stakes']);

    const leaked = story.qualityReasonCodes;
    expect(Object.isFrozen(leaked)).toBe(true);
    expect(() => {
      (leaked as string[]).push('recent');
    }).toThrow();
    expect(story.qualityReasonCodes).toEqual(['clear_stakes']);
  });

  it('validates and trims gate, parked and hold fields', () => {
    const story = new Story('channel-1', 'news_roundup', 'open');
    story.reporterSuitable = true;
    story.gatePromptVersion = '  gate-v1  ';
    story.gatedAt = when;
    story.parkedReason = 'gate_failed';
    story.heldBySlotId = '  slot-1  ';
    story.heldByClaimId = '  claim-1  ';
    story.heldAt = when;
    story.reporterPiece = true;
    story.airedSegmentId = '  segment-1  ';
    story.airedAt = when;
    story.cooldownUntil = when;

    expect(story.reporterSuitable).toBe(true);
    expect(story.gatePromptVersion).toBe('gate-v1');
    expect(story.gatedAt).toEqual(when);
    expect(story.parkedReason).toBe('gate_failed');
    expect(story.heldBySlotId).toBe('slot-1');
    expect(story.heldByClaimId).toBe('claim-1');
    expect(story.heldAt).toEqual(when);
    expect(story.reporterPiece).toBe(true);
    expect(story.airedSegmentId).toBe('segment-1');
    expect(story.airedAt).toEqual(when);
    expect(story.cooldownUntil).toEqual(when);

    for (const reason of [
      'precheck_failed',
      'gate_failed',
      'stale',
      'duplicate',
      'writer_rejected',
    ] as const) {
      story.parkedReason = reason;
      expect(story.parkedReason).toBe(reason);
    }
    story.parkedReason = null;
    expect(story.parkedReason).toBeNull();
    expect(() => {
      story.parkedReason = 'boring' as never;
    }).toThrow('Invalid parked reason');

    for (const bad of ['   ']) {
      expect(() => {
        story.heldBySlotId = bad;
      }).toThrow('Story heldBySlotId cannot be empty');
      expect(() => {
        story.heldByClaimId = bad;
      }).toThrow('Story heldByClaimId cannot be empty');
      expect(() => {
        story.airedSegmentId = bad;
      }).toThrow('Story airedSegmentId cannot be empty');
    }
    story.gatePromptVersion = '   ';
    expect(story.gatePromptVersion).toBeNull();
    story.heldBySlotId = null;
    story.heldByClaimId = null;
    story.airedSegmentId = null;
    expect(story.heldBySlotId).toBeNull();
    expect(story.heldByClaimId).toBeNull();
    expect(story.airedSegmentId).toBeNull();
  });

  it('keeps every timestamp as a defensive copy and rejects invalid dates', () => {
    const useBy = new Date('2026-12-20T10:00:00.000Z');
    const created = new Date('2026-12-17T08:00:00.000Z');
    const updated = new Date('2026-12-17T09:00:00.000Z');
    const gated = new Date('2026-12-17T10:00:00.000Z');
    const held = new Date('2026-12-17T11:00:00.000Z');
    const aired = new Date('2026-12-17T12:00:00.000Z');
    const cooldown = new Date('2026-12-20T12:00:00.000Z');
    const story = new Story(
      'channel-1',
      'call_in',
      'open',
      'Title',
      useBy,
      'story-1',
      created,
      updated,
    );
    story.gatedAt = gated;
    story.heldAt = held;
    story.airedAt = aired;
    story.cooldownUntil = cooldown;
    for (const value of [
      useBy,
      created,
      updated,
      gated,
      held,
      aired,
      cooldown,
    ]) {
      value.setTime(0);
    }

    expect(story.createdAt.toISOString()).toBe('2026-12-17T08:00:00.000Z');
    expect(story.updatedAt.toISOString()).toBe('2026-12-17T09:00:00.000Z');
    expect(story.useByAt.toISOString()).toBe('2026-12-20T10:00:00.000Z');
    expect(story.gatedAt?.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    expect(story.heldAt?.toISOString()).toBe('2026-12-17T11:00:00.000Z');
    expect(story.airedAt?.toISOString()).toBe('2026-12-17T12:00:00.000Z');
    expect(story.cooldownUntil?.toISOString()).toBe('2026-12-20T12:00:00.000Z');

    const leaked = story.createdAt;
    leaked.setTime(0);
    expect(story.createdAt.toISOString()).toBe('2026-12-17T08:00:00.000Z');
    story.updatedAt = new Date('2026-12-18T00:00:00.000Z');
    const leakedUpdated = story.updatedAt;
    leakedUpdated.setTime(0);
    expect(story.updatedAt.toISOString()).toBe('2026-12-18T00:00:00.000Z');

    expect(() => {
      story.useByAt = new Date('invalid');
    }).toThrow('useByAt must be a valid Date');
    for (const set of [
      () => {
        story.gatedAt = new Date('invalid');
      },
      () => {
        story.heldAt = new Date('invalid');
      },
      () => {
        story.airedAt = new Date('invalid');
      },
      () => {
        story.cooldownUntil = new Date('invalid');
      },
    ]) {
      expect(set).toThrow(/must be a valid Date/);
    }
    expect(() => {
      story.updatedAt = new Date('invalid');
    }).toThrow('updatedAt must be a valid Date');
    expect(
      () =>
        new Story(
          'channel-1',
          'call_in',
          'open',
          'Title',
          when,
          's',
          new Date('invalid'),
        ),
    ).toThrow('createdAt must be a valid Date');
  });

  it('clears nullable date fields', () => {
    const story = new Story('channel-1', 'call_in', 'open', 'Title', when);
    story.gatedAt = when;
    story.heldAt = when;
    story.airedAt = when;
    story.cooldownUntil = when;
    story.gatedAt = null;
    story.heldAt = null;
    story.airedAt = null;
    story.cooldownUntil = null;
    expect(story.gatedAt).toBeNull();
    expect(story.heldAt).toBeNull();
    expect(story.airedAt).toBeNull();
    expect(story.cooldownUntil).toBeNull();
  });
});
