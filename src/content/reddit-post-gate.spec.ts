import { redditPostRemovalReason } from './reddit-post-gate';

describe('redditPostRemovalReason', () => {
  it('lets the real live deleted-author post through', () => {
    expect(
      redditPostRemovalReason({
        title: 'What’s a bad career to enter right now?',
        selftext: '',
      }),
    ).toBeNull();
  });

  it.each([
    ['deleted-by-user title', { title: '[deleted by user]', selftext: '' }],
    ['missing title', { title: '', selftext: 'body' }],
    [
      'Reddit filters notice',
      {
        title: 'T',
        selftext: 'Sorry, this post was removed by Reddit’s filters.',
      },
    ],
    [
      'deleted notice',
      {
        title: 'T',
        selftext:
          'Sorry, this post was deleted by the person who originally posted it.',
      },
    ],
    [
      'moderator notice',
      {
        title: 'T',
        selftext: 'Sorry, this post has been removed by the moderators of r/x.',
      },
    ],
  ])('rejects %s', (_name, fields) => {
    expect(redditPostRemovalReason(fields)).not.toBeNull();
  });
});
