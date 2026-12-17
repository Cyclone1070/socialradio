import { StoryItem } from './story-item.entity';
import type { RedditStoryItemPayload } from '../types/story.types';

const when = new Date('2026-12-17T10:00:00.000Z');

function redditPayload(): RedditStoryItemPayload {
  return {
    postKind: 'link',
    body: 'The whole post body',
    comments: [
      {
        id: 'comment-1',
        redditId: 'rc1',
        author: 'bob',
        body: 'A low-scored but kept comment',
        score: -2,
        publishedAt: '2026-12-16T01:00:00.000Z',
        parentRedditId: null,
        isOp: false,
      },
    ],
    linkSnapshot: {
      status: 'ok',
      canonicalUrl: 'https://example.com/story',
      finalUrl: 'https://example.com/story',
      title: 'Story',
      siteName: 'Example',
      author: null,
      publishedAt: null,
      text: 'Snapshot text',
      truncated: false,
      images: [
        {
          position: 0,
          storedPath: 'link/images/a.jpeg',
          sha256: 'a'.repeat(64),
          width: 100,
          height: 80,
          caption: 'Caption',
          fetchStatus: 'stored',
        },
      ],
      failureCode: null,
      contentHash: 'hash-1',
    },
    media: [
      {
        id: 'media-1',
        position: 0,
        mediaKind: 'image',
        sourceUrl: 'https://i.redd.it/a.jpeg',
        storedPath: 'reddit/images/a.jpeg',
        sha256: 'b'.repeat(64),
        width: 1080,
        height: 720,
        fetchStatus: 'stored',
      },
    ],
  };
}

describe('StoryItem entity', () => {
  it('starts with LLD defaults', () => {
    const item = new StoryItem();
    expect(item.id).toBeUndefined();
    expect(item.author).toBeNull();
    expect(item.score).toBeNull();
    expect(item.suppressed).toBe(false);
  });

  it('constructs and trims its identity, source and material fields', () => {
    const payload = redditPayload();
    const item = new StoryItem(
      ' channel-1 ',
      ' story-1 ',
      'reddit_post',
      ' item-1 ',
      'reddit',
      ' source-1 ',
      ' AskReddit ',
      ' Post title ',
      ' https://www.reddit.com/r/x/comments/r1/ ',
      when,
      payload,
      0,
      'story-item-1',
      when,
    );
    item.author = '  alice  ';
    item.score = 42;
    item.suppressed = true;

    expect(item.id).toBe('story-item-1');
    expect(item.channelId).toBe('channel-1');
    expect(item.storyId).toBe('story-1');
    expect(item.itemKind).toBe('reddit_post');
    expect(item.itemId).toBe('item-1');
    expect(item.sourceKind).toBe('reddit');
    expect(item.sourceId).toBe('source-1');
    expect(item.sourceName).toBe('AskReddit');
    expect(item.title).toBe('Post title');
    expect(item.url).toBe('https://www.reddit.com/r/x/comments/r1/');
    expect(item.author).toBe('alice');
    expect(item.score).toBe(42);
    expect(item.publishedAt).toEqual(when);
    expect(item.payload).toEqual(payload);
    expect(item.suppressed).toBe(true);
    expect(item.position).toBe(0);
    expect(item.addedAt).toEqual(when);
  });

  it('accepts the RSS item shape and clears nullable fields', () => {
    const item = new StoryItem();
    item.channelId = 'channel-1';
    item.storyId = 'story-1';
    item.itemKind = 'rss_article';
    item.itemId = 'article-1';
    item.sourceKind = 'rss';
    item.sourceId = 'feed-1';
    item.sourceName = 'Example News';
    item.title = 'Article';
    item.url = 'https://example.com/article';
    item.publishedAt = when;
    item.payload = {
      summary: 'Summary',
      content: 'Content',
      publication: 'Example News',
      link: 'https://example.com/article',
      linkSnapshot: null,
      media: [],
    };
    item.position = 1;
    item.addedAt = when;
    item.author = '   ';
    item.score = null;

    expect(item.itemKind).toBe('rss_article');
    expect(item.sourceKind).toBe('rss');
    expect(item.author).toBeNull();
    expect(item.score).toBeNull();
    expect(item.position).toBe(1);
  });

  it('rejects invalid kinds, ids, positions and scores', () => {
    const item = new StoryItem();
    expect(() => {
      item.itemKind = 'tweet' as never;
    }).toThrow('Invalid story item kind');
    expect(() => {
      item.sourceKind = 'youtube' as never;
    }).toThrow('Invalid story item source kind');
    for (const [field, message] of [
      ['channelId', 'StoryItem channelId cannot be empty'],
      ['storyId', 'StoryItem storyId cannot be empty'],
      ['itemId', 'StoryItem itemId cannot be empty'],
      ['sourceId', 'StoryItem sourceId cannot be empty'],
      ['sourceName', 'StoryItem sourceName cannot be empty'],
    ] as const) {
      expect(() => {
        item[field] = '   ';
      }).toThrow(message);
    }
    expect(() => {
      item.position = -1;
    }).toThrow('StoryItem position must be an integer >= 0');
    expect(() => {
      item.position = 1.5;
    }).toThrow('StoryItem position must be an integer >= 0');
    expect(() => {
      item.score = 1.5;
    }).toThrow('StoryItem score must be an integer or null');
    expect(() => {
      item.score = Number.NaN;
    }).toThrow('StoryItem score must be an integer or null');
  });

  it('requires a payload and deep-clones it on the way in and out', () => {
    const item = new StoryItem('channel-1', 'story-1', 'reddit_post', 'item-1');
    expect(() => {
      item.payload = null as never;
    }).toThrow('StoryItem payload is required');

    const payload = redditPayload();
    item.payload = payload;
    payload.body = 'mutated';
    payload.comments[0].body = 'mutated comment';
    payload.linkSnapshot!.images[0].caption = 'mutated caption';
    payload.media[0].sourceUrl = 'mutated media';

    expect(item.payload).toEqual(redditPayload());
    const leaked = item.payload;
    leaked.comments[0].body = 'leaked';
    leaked.media[0].storedPath = 'leaked';
    expect(item.payload).toEqual(redditPayload());
    expect(item.payload).not.toBe(payload);
  });

  it('clones publication and added timestamps and rejects invalid dates', () => {
    const published = new Date('2026-12-16T08:00:00.000Z');
    const added = new Date('2026-12-17T09:00:00.000Z');
    const item = new StoryItem(
      'channel-1',
      'story-1',
      'reddit_post',
      'item-1',
      'reddit',
      'source-1',
      'AskReddit',
      'Title',
      'https://example.com',
      published,
      redditPayload(),
      0,
      'story-item-1',
      added,
    );
    published.setTime(0);
    added.setTime(0);
    expect(item.publishedAt.toISOString()).toBe('2026-12-16T08:00:00.000Z');
    expect(item.addedAt.toISOString()).toBe('2026-12-17T09:00:00.000Z');
    const leakedPublished = item.publishedAt;
    leakedPublished.setTime(0);
    expect(item.publishedAt.toISOString()).toBe('2026-12-16T08:00:00.000Z');
    const leakedAdded = item.addedAt;
    leakedAdded.setTime(0);
    expect(item.addedAt.toISOString()).toBe('2026-12-17T09:00:00.000Z');

    expect(() => {
      item.publishedAt = new Date('invalid');
    }).toThrow('publishedAt must be a valid Date');
    expect(() => {
      item.addedAt = new Date('invalid');
    }).toThrow('addedAt must be a valid Date');
  });
});
