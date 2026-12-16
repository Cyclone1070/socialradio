import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateSubredditDto } from './update-subreddit.dto';

describe('UpdateSubredditDto', () => {
  it.each(['top', 'controversial'])('accepts commentSort %s', async (sort) => {
    const dto = plainToInstance(UpdateSubredditDto, { commentSort: sort });

    await expect(validate(dto)).resolves.toEqual([]);
  });

  it.each([undefined, 'best', 'TOP'])(
    'rejects commentSort %p',
    async (sort) => {
      const dto = plainToInstance(UpdateSubredditDto, { commentSort: sort });

      const errors = await validate(dto);
      expect(errors).toHaveLength(1);
      expect(errors[0].property).toBe('commentSort');
    },
  );
});
