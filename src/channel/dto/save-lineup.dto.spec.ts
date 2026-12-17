import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { SaveLineupDto, SaveLineupSlotDto } from './save-lineup.dto';

function toDto(body: unknown): SaveLineupDto {
  return plainToInstance(SaveLineupDto, body);
}

describe('SaveLineupDto', () => {
  const callInSlot = () => ({
    kind: 'call_in',
    durationSeconds: 900,
    sources: [{ kind: 'reddit', id: 'sub-1' }],
  });

  it('accepts an ordered slots array with the optional slot settings', async () => {
    const dto = toDto({
      slots: [
        callInSlot(),
        {
          kind: 'news_roundup',
          durationSeconds: 900,
          storyCount: 2,
          focus: '  local politics  ',
          allowFieldReporter: true,
          maxItemsPerSource: 2,
          sources: [
            { kind: 'rss', id: ' feed-1 ' },
            { kind: 'rss', id: 'feed-2' },
          ],
        },
      ],
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.slots).toHaveLength(2);
    expect(dto.slots[0].storyCount).toBeUndefined();
    expect(dto.slots[1].storyCount).toBe(2);
    expect(dto.slots[1].sources[0].id).toBe('feed-1');
  });

  it('accepts an empty slots array to clear the line-up', async () => {
    const dto = toDto({ slots: [] });
    await expect(validate(dto)).resolves.toEqual([]);
  });

  it('rejects a body without a slots array', async () => {
    const errors = await validate(toDto({}));
    expect(errors.map((error) => error.property)).toContain('slots');
  });

  it('rejects invalid top-level slot fields via nested validation', async () => {
    const base = callInSlot();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...base, kind: 'ad' }, 'kind'],
      [{ ...base, durationSeconds: 0 }, 'durationSeconds'],
      [{ ...base, durationSeconds: 7201 }, 'durationSeconds'],
      [{ ...base, durationSeconds: 900.5 }, 'durationSeconds'],
      [{ ...base, storyCount: 0 }, 'storyCount'],
      [{ ...base, storyCount: 6 }, 'storyCount'],
      [{ ...base, allowFieldReporter: 'yes' }, 'allowFieldReporter'],
      [{ ...base, maxItemsPerSource: 0 }, 'maxItemsPerSource'],
      [{ ...base, focus: 42 }, 'focus'],
      [{ ...base, sources: [] }, 'sources'],
      [{ ...base, sources: [{ kind: 'reddit', id: '   ' }] }, 'sources'],
      [{ ...base, sources: [{ kind: 'mastodon', id: 'x' }] }, 'sources'],
    ];

    const invalidProperties = (
      errors: Awaited<ReturnType<typeof validate>>,
    ): string[] =>
      errors.flatMap((error) => [
        error.property,
        ...invalidProperties(error.children ?? []),
      ]);

    for (const [slot, property] of cases) {
      const dto = toDto({ slots: [slot] });
      const errors = await validate(dto, { whitelist: true });
      expect(errors.map((error) => error.property)).toContain('slots');
      expect(invalidProperties(errors)).toContain(property);
    }
  });

  it('allows null optional settings and null maxItemsPerSource', async () => {
    const dto = plainToInstance(SaveLineupSlotDto, {
      kind: 'news_roundup',
      durationSeconds: 900,
      focus: null,
      maxItemsPerSource: null,
      sources: [{ kind: 'rss', id: 'feed-1' }],
    });
    await expect(validate(dto)).resolves.toEqual([]);
  });
});
