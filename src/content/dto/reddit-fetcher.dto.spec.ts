import {
  parseFetcherPayload,
  RedditFetcherContractError,
  topPostsResponseSchema,
} from './reddit-fetcher.dto';

const page = {
  posts: [
    {
      id: 'abc123',
      title: 'A title',
      selftext: 'A body',
      author: 'someone',
      score: 42,
      created_utc: 1_790_000_000,
      permalink: '/r/x/comments/abc123/a_title/',
    },
  ],
  after: null,
  isInvalid: false,
};

describe('reddit fetcher contract', () => {
  it('accepts a payload that satisfies the contract, including fields we do not use', () => {
    const parsed = parseFetcherPayload(
      topPostsResponseSchema,
      page,
      '/top-posts/x',
    );

    expect(parsed.posts).toHaveLength(1);
    expect(parsed.posts[0].id).toBe('abc123');
    expect(parsed.isInvalid).toBe(false);
  });

  it('rejects a payload whose required field was renamed, and names the field', () => {
    const renamed = {
      posts: [
        {
          id: 'abc123',
          titleText: 'A title',
          selftext: 'A body',
          author: 'someone',
          score: 42,
          created_utc: 1_790_000_000,
        },
      ],
      after: null,
      isInvalid: false,
    };

    expect(() =>
      parseFetcherPayload(topPostsResponseSchema, renamed, '/top-posts/x'),
    ).toThrow(RedditFetcherContractError);

    expect(() =>
      parseFetcherPayload(topPostsResponseSchema, renamed, '/top-posts/x'),
    ).toThrow(/posts\.0\.title/);
  });

  it('accepts the material fields the fetcher emits, including null optional values', () => {
    const materialPage = {
      posts: [
        {
          ...page.posts[0],
          url: 'https://www.reddit.com/r/x/comments/abc123/a_title/',
          kind: 'gallery',
          link_url: null,
          image_urls: ['https://i.redd.it/a.jpeg', 'https://i.redd.it/b.jpeg'],
        },
        {
          ...page.posts[0],
          id: 'def456',
          url: null,
          kind: null,
          link_url: 'https://example.com/story',
          image_urls: null,
        },
        {
          ...page.posts[0],
          id: 'ghi789',
        },
      ],
      after: null,
      isInvalid: false,
    };

    const parsed = parseFetcherPayload(
      topPostsResponseSchema,
      materialPage,
      '/top-posts/x',
    );

    expect(parsed.posts[0]).toMatchObject({
      url: 'https://www.reddit.com/r/x/comments/abc123/a_title/',
      kind: 'gallery',
      link_url: null,
      image_urls: ['https://i.redd.it/a.jpeg', 'https://i.redd.it/b.jpeg'],
    });
    expect(parsed.posts[1]).toMatchObject({
      url: null,
      kind: null,
      link_url: 'https://example.com/story',
      image_urls: null,
    });
    expect(parsed.posts[2]).toMatchObject({
      id: 'ghi789',
    });
    expect(parsed.posts[2]).not.toHaveProperty('kind');
  });

  it('rejects a material field with the wrong shape', () => {
    const badKind = {
      ...page,
      posts: [{ ...page.posts[0], kind: 'poll' }],
    };
    expect(() =>
      parseFetcherPayload(topPostsResponseSchema, badKind, '/top-posts/x'),
    ).toThrow(/posts\.0\.kind/);

    const badImages = {
      ...page,
      posts: [{ ...page.posts[0], image_urls: 'https://i.redd.it/a.jpeg' }],
    };
    expect(() =>
      parseFetcherPayload(topPostsResponseSchema, badImages, '/top-posts/x'),
    ).toThrow(/posts\.0\.image_urls/);
  });
});
