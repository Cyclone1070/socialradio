import { SlotSource } from './slot-source.entity';

describe('SlotSource entity', () => {
  it('constructs a reddit link with exactly one source id', () => {
    const source = new SlotSource('slot-1', 'reddit', 'sub-1', 'ss-1');
    expect(source.id).toBe('ss-1');
    expect(source.slotId).toBe('slot-1');
    expect(source.sourceKind).toBe('reddit');
    expect(source.redditSourceId).toBe('sub-1');
    expect(source.rssFeedId).toBeNull();
  });

  it('constructs an RSS link', () => {
    const source = new SlotSource(' slot-2 ', 'rss', ' feed-1 ');
    expect(source.slotId).toBe('slot-2');
    expect(source.sourceKind).toBe('rss');
    expect(source.redditSourceId).toBeNull();
    expect(source.rssFeedId).toBe('feed-1');
  });

  it('rejects mismatched or conflicting source ids', () => {
    const source = new SlotSource('slot-1', 'reddit', 'sub-1');
    expect(() => {
      source.rssFeedId = 'feed-1';
    }).toThrow('SlotSource sourceKind must match the set source id');
    source.redditSourceId = 'sub-2';
    expect(source.redditSourceId).toBe('sub-2');
    expect(source.rssFeedId).toBeNull();

    const conflicting = new SlotSource();
    conflicting.slotId = 'slot-1';
    conflicting.redditSourceId = 'sub-1';
    expect(() => {
      conflicting.rssFeedId = 'feed-1';
    }).toThrow('SlotSource must reference exactly one source');

    const other = new SlotSource();
    expect(() => {
      // @ts-expect-error test runtime invalid value
      other.sourceKind = 'youtube';
    }).toThrow('Invalid source kind');

    const wrongKind = new SlotSource('slot-1', 'rss', 'feed-1');
    expect(() => {
      wrongKind.redditSourceId = 'sub-1';
    }).toThrow('SlotSource sourceKind must match the set source id');
    expect(() => {
      wrongKind.sourceKind = 'reddit';
    }).toThrow('SlotSource sourceKind must match the set source id');
  });

  it('allows clearing a source id and requires a non-empty slot id', () => {
    const source = new SlotSource('slot-1', 'rss', 'feed-1');
    source.rssFeedId = null;
    expect(source.rssFeedId).toBeNull();

    expect(() => {
      source.slotId = '  ';
    }).toThrow('SlotSource slotId cannot be empty');
    expect(() => {
      source.rssFeedId = '   ';
    }).toThrow('SlotSource rssFeedId cannot be empty');
  });
});
