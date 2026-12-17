import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateSubredditDto } from './create-subreddit.dto';

describe('CreateSubredditDto', () => {
  it('accepts and normalizes a subreddit name', async () => {
    const dto = plainToInstance(CreateSubredditDto, {
      name: '  AskReddit  ',
    });

    await expect(validate(dto)).resolves.toEqual([]);
    expect(dto.name).toBe('askreddit');
  });

  it('rejects an empty or whitespace-only name', async () => {
    const dto = plainToInstance(CreateSubredditDto, { name: '   ' });

    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toContain('name');
  });
});
