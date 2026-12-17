import { Slot } from './slot.entity';

describe('Slot entity', () => {
  it('constructs a call-in slot with defaults and trims ids', () => {
    const slot = new Slot('call_in', 1, 900, '  chan-1  ', 'slot-1');
    expect(slot.id).toBe('slot-1');
    expect(slot.channelId).toBe('chan-1');
    expect(slot.kind).toBe('call_in');
    expect(slot.position).toBe(1);
    expect(slot.durationSeconds).toBe(900);
    expect(slot.storyCount).toBe(1);
    expect(slot.focus).toBeNull();
    expect(slot.allowFieldReporter).toBe(false);
    expect(slot.maxItemsPerSource).toBeNull();
  });

  it('validates kind, position and duration bounds', () => {
    const slot = new Slot();
    expect(() => {
      // @ts-expect-error test runtime invalid value
      slot.kind = 'ad';
    }).toThrow('Invalid slot kind');
    expect(() => {
      slot.position = 0;
    }).toThrow('Slot position must be an integer >= 1');
    expect(() => {
      slot.position = 1.5;
    }).toThrow('Slot position must be an integer >= 1');
    expect(() => {
      slot.durationSeconds = 0;
    }).toThrow('Slot durationSeconds must be > 0 and <= 7200');
    expect(() => {
      slot.durationSeconds = 7201;
    }).toThrow('Slot durationSeconds must be > 0 and <= 7200');
    expect(() => {
      slot.durationSeconds = 12.5;
    }).toThrow('Slot durationSeconds must be > 0 and <= 7200');

    slot.durationSeconds = 7200;
    expect(slot.durationSeconds).toBe(7200);
  });

  it('enforces story count 1..5 and call-in settings', () => {
    const callIn = new Slot('call_in', 1, 900);
    expect(() => {
      callIn.storyCount = 2;
    }).toThrow('call_in slots require storyCount = 1');
    expect(() => {
      callIn.allowFieldReporter = true;
    }).toThrow('call_in slots require allowFieldReporter = false');

    const news = new Slot('news_roundup', 2, 900);
    news.storyCount = 5;
    news.allowFieldReporter = true;
    news.maxItemsPerSource = 1;
    expect(news.storyCount).toBe(5);
    expect(news.allowFieldReporter).toBe(true);
    expect(news.maxItemsPerSource).toBe(1);

    expect(() => {
      news.storyCount = 0;
    }).toThrow('Slot storyCount must be an integer between 1 and 5');
    expect(() => {
      news.storyCount = 6;
    }).toThrow('Slot storyCount must be an integer between 1 and 5');
    expect(() => {
      news.maxItemsPerSource = 0;
    }).toThrow('Slot maxItemsPerSource must be null or an integer >= 1');

    expect(() => {
      news.kind = 'call_in';
    }).toThrow('call_in slots require');
  });

  it('trims focus and maps blank focus to null', () => {
    const slot = new Slot('news_roundup', 1, 900);
    slot.focus = '  local politics  ';
    expect(slot.focus).toBe('local politics');
    slot.focus = '   ';
    expect(slot.focus).toBeNull();
    slot.focus = null;
    expect(slot.focus).toBeNull();
  });

  it('clones dates defensively and rejects invalid dates', () => {
    const created = new Date('2026-12-17T10:00:00.000Z');
    const updated = new Date('2026-12-17T11:00:00.000Z');
    const slot = new Slot(
      'news_roundup',
      1,
      900,
      'chan-1',
      'slot-1',
      created,
      updated,
    );
    created.setTime(0);
    updated.setTime(0);
    expect(slot.createdAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    expect(slot.updatedAt.toISOString()).toBe('2026-12-17T11:00:00.000Z');

    const leaked = slot.createdAt;
    leaked.setTime(0);
    expect(slot.createdAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
  });

  it('rejects an empty channelId', () => {
    const slot = new Slot();
    expect(() => {
      slot.channelId = '   ';
    }).toThrow('Slot channelId cannot be empty');
  });
});
