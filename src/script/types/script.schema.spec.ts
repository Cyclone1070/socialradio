import {
  TURN_PACES,
  TURN_STYLES,
  VOCAL_TAGS,
  scriptSchema,
  turnDeliverySchema,
} from './script.schema';

function turns(count = 5) {
  return Array.from({ length: count }, (_, index) => ({
    speaker: index % 3 === 0 ? 'Nina' : index % 3 === 1 ? 'Sam' : 'Caller',
    text: 'This is a spoken line.',
    delivery: { style: 'warm' },
  }));
}

function callIn(overrides: Record<string, unknown> = {}) {
  return {
    slotId: 'slot-1',
    kind: 'call_in',
    storyIds: ['story-1'],
    outline: 'STEP 1 ... STEP 2 ... STEP 3 ... STEP 4 ...',
    turns: turns(),
    ...overrides,
  };
}

describe('script vocabulary and accepted script schema', () => {
  it('defines the agreed delivery vocabulary', () => {
    expect(TURN_STYLES).toEqual([
      'warm',
      'cheerful',
      'excited',
      'sad',
      'frightened',
      'calm',
      'serious',
      'wry',
      'tender',
      'whispering',
      'dramatic',
      'documentary',
    ]);
    expect(TURN_PACES).toEqual(['slow', 'fast']);
    expect(VOCAL_TAGS).toContain('<heavy breath>');
    expect(VOCAL_TAGS).toContain('<short pause>');
    expect(VOCAL_TAGS).toContain('<throat-clearing>');
    expect(new Set(VOCAL_TAGS).size).toBe(VOCAL_TAGS.length);
  });

  it('requires a style on every turn, allows one pace, and rejects unknown delivery fields', () => {
    expect(turnDeliverySchema.safeParse({ style: 'wry' }).success).toBe(true);
    expect(
      turnDeliverySchema.safeParse({ style: 'wry', pace: 'slow' }).success,
    ).toBe(true);
    expect(
      turnDeliverySchema.safeParse({ style: 'wry', pace: 'medium' }).success,
    ).toBe(false);
    expect(
      turnDeliverySchema.safeParse({ style: 'wry', seed: 1 }).success,
    ).toBe(false);
    expect(turnDeliverySchema.safeParse({}).success).toBe(false);
  });

  it('accepts the two valid script shapes and rejects impossible combinations', () => {
    expect(scriptSchema.safeParse(callIn()).success).toBe(true);
    expect(
      scriptSchema.safeParse({
        ...callIn(),
        kind: 'news_roundup',
        outline: null,
      }).success,
    ).toBe(true);
    expect(scriptSchema.safeParse({ ...callIn(), outline: null }).success).toBe(
      false,
    );
    expect(
      scriptSchema.safeParse({
        ...callIn(),
        kind: 'news_roundup',
        outline: 'stale',
      }).success,
    ).toBe(false);
  });

  it('rejects an empty story list, fewer than five turns, free text direction and a missing delivery', () => {
    expect(scriptSchema.safeParse(callIn({ storyIds: [] })).success).toBe(
      false,
    );
    expect(scriptSchema.safeParse(callIn({ turns: turns(4) })).success).toBe(
      false,
    );
    const noDelivery = turns();
    delete (noDelivery[0] as { delivery?: unknown }).delivery;
    expect(scriptSchema.safeParse(callIn({ turns: noDelivery })).success).toBe(
      false,
    );
    const directed = turns();
    Object.assign(directed[0], { direction: 'say it warmly' });
    expect(scriptSchema.safeParse(callIn({ turns: directed })).success).toBe(
      false,
    );
  });
});
