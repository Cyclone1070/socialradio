import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateRssFeedDto } from './create-rss-feed.dto';

describe('CreateRssFeedDto', () => {
  it('accepts a named http(s) feed and trims its fields', async () => {
    const dto = plainToInstance(CreateRssFeedDto, {
      name: '  Example News  ',
      url: '  https://example.com/feed.xml  ',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.name).toBe('Example News');
    expect(dto.url).toBe('https://example.com/feed.xml');
  });

  it('rejects a blank name', async () => {
    const dto = plainToInstance(CreateRssFeedDto, {
      name: '   ',
      url: 'https://example.com/feed.xml',
    });

    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toContain('name');
  });

  it.each(['not a url', 'ftp://example.com/feed.xml', 'file:///tmp/feed'])(
    'rejects url %p',
    async (url) => {
      const dto = plainToInstance(CreateRssFeedDto, {
        name: 'Example News',
        url,
      });

      const errors = await validate(dto);
      expect(errors.map((error) => error.property)).toContain('url');
    },
  );
});
