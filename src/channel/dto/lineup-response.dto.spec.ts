import { Slot } from '../entities/slot.entity';
import { SlotSource } from '../entities/slot-source.entity';
import { toLineupResponse, toLineupSlotResponse } from './lineup-response.dto';

describe('line-up response DTO mapping', () => {
  it('maps a slot with settings and sorted source refs', () => {
    const slot = new Slot(
      'news_roundup',
      2,
      900,
      'chan-1',
      'slot-2',
      new Date('2026-12-17T10:00:00.000Z'),
      new Date('2026-12-17T10:00:00.000Z'),
    );
    slot.storyCount = 2;
    slot.focus = 'local politics';
    slot.allowFieldReporter = true;
    slot.maxItemsPerSource = 1;

    const sources = [
      new SlotSource('slot-2', 'rss', 'feed-b', 'ss-2'),
      new SlotSource('slot-2', 'rss', 'feed-a', 'ss-1'),
    ];

    expect(toLineupSlotResponse(slot, sources)).toEqual({
      id: 'slot-2',
      position: 2,
      kind: 'news_roundup',
      durationSeconds: 900,
      storyCount: 2,
      focus: 'local politics',
      allowFieldReporter: true,
      maxItemsPerSource: 1,
      sources: [
        { kind: 'rss', id: 'feed-a' },
        { kind: 'rss', id: 'feed-b' },
      ],
    });
  });

  it('maps a line-up with loop order and cursor state', () => {
    const slot = new Slot('call_in', 1, 900, 'chan-1', 'slot-1');
    const source = new SlotSource('slot-1', 'reddit', 'sub-1', 'ss-1');

    const response = toLineupResponse({
      channelId: 'chan-1',
      slots: [{ slot, sources: [source] }],
      loopOrder: [1],
      nextSlotPosition: 1,
    });

    expect(response).toEqual({
      channelId: 'chan-1',
      slots: [
        {
          id: 'slot-1',
          position: 1,
          kind: 'call_in',
          durationSeconds: 900,
          storyCount: 1,
          focus: null,
          allowFieldReporter: false,
          maxItemsPerSource: null,
          sources: [{ kind: 'reddit', id: 'sub-1' }],
        },
      ],
      loopOrder: [1],
      nextSlotPosition: 1,
    });
  });

  it('maps an empty line-up to a null loop order', () => {
    expect(
      toLineupResponse({
        channelId: 'chan-1',
        slots: [],
        loopOrder: null,
        nextSlotPosition: 1,
      }),
    ).toEqual({
      channelId: 'chan-1',
      slots: [],
      loopOrder: null,
      nextSlotPosition: 1,
    });
  });
});
