import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateRssFeedDto } from './update-rss-feed.dto';

describe('UpdateRssFeedDto', () => {
  it('accepts a name-only or url-only patch', async () => {
    const named = plainToInstance(UpdateRssFeedDto, { name: 'Renamed' });
    await expect(validate(named)).resolves.toEqual([]);

    const url = plainToInstance(UpdateRssFeedDto, {
      url: 'https://example.com/new.xml',
    });
    await expect(validate(url)).resolves.toEqual([]);
  });

  it('trims provided fields', async () => {
    const dto = plainToInstance(UpdateRssFeedDto, {
      name: '  Renamed  ',
      url: '  https://example.com/new.xml  ',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.name).toBe('Renamed');
    expect(dto.url).toBe('https://example.com/new.xml');
  });

  it('rejects a blank provided name or an unsafe protocol', async () => {
    const named = plainToInstance(UpdateRssFeedDto, { name: '   ' });
    const namedErrors = await validate(named);
    expect(namedErrors.map((error) => error.property)).toContain('name');

    const url = plainToInstance(UpdateRssFeedDto, {
      url: 'ftp://example.com/feed.xml',
    });
    const urlErrors = await validate(url);
    expect(urlErrors.map((error) => error.property)).toContain('url');
  });
});
