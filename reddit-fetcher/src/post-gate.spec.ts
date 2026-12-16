import { postRemovalReason } from './post-gate';

// Field values below come from captured real rendered posts:
//   live deleted author: https://www.reddit.com/r/AskReddit/comments/1yh6f0m/
//   deleted by user:     https://www.reddit.com/r/AITAH/comments/1io76zy/
//   Reddit removed:      https://www.reddit.com/r/AITAH/comments/1io7wsm/
describe('postRemovalReason', () => {
  it('lets the live post whose author is deleted through', () => {
    expect(
      postRemovalReason({
        title: 'What’s a bad career to enter right now?',
        selftext: '',
        removedBanner: '',
      }),
    ).toBeNull();
  });

  it.each([
    [
      'deleted-by-user title',
      { title: '[deleted by user]', selftext: '', removedBanner: '' },
    ],
    [
      'Reddit filters banner',
      {
        title:
          'I Will Create Stunning AI-Generated Headshots for LinkedIn, CV, Instagram & More',
        selftext: '',
        removedBanner: 'Sorry, this post was removed by Reddit’s filters.',
      },
    ],
    ['missing title', { title: '', selftext: 'body', removedBanner: '' }],
    [
      'removed notice in selftext',
      {
        title: 'T',
        selftext: 'Sorry, this post has been removed by the moderators of r/x.',
        removedBanner: '',
      },
    ],
    [
      'deleted notice in selftext',
      {
        title: 'T',
        selftext:
          'Sorry, this post was deleted by the person who originally posted it.',
        removedBanner: '',
      },
    ],
  ])('rejects %s', (_name, fields) => {
    expect(postRemovalReason(fields)).not.toBeNull();
  });

  it('allows an empty body (a link post) when the post is otherwise live', () => {
    expect(
      postRemovalReason({
        title: 'A link post',
        selftext: '',
        removedBanner: '',
      }),
    ).toBeNull();
  });
});
