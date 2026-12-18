import { StoryItem } from './entities/story-item.entity';
import type { StoryItemPayload } from './types/story.types';
import type { LinkSnapshot } from '../content/types/link-snapshot.types';
import type { PostMediaData } from '../content/types/post-media.types';
import type {
  RedditContentItem,
  RssContentItem,
} from '../content/types/content-item.types';
import {
  contentItemFromStoryItem,
  storyItemPayloadFromContentItem,
} from './story-item.mapper';
import { serializeLocalFeatures } from '../content/local-features';

const LOCAL_FEATURES = serializeLocalFeatures({
  width: 120,
  height: 90,
  keypoints: [
    [10, 20],
    [30, 40],
  ],
  descriptors: new Uint8Array(64).fill(0x5a),
});

const published = new Date('2026-12-17T09:00:00.000Z');
const added = new Date('2026-12-17T12:00:00.000Z');

function linkSnapshot(): LinkSnapshot {
  return {
    status: 'ok',
    canonicalUrl: 'https://example.com/story',
    finalUrl: 'https://example.com/story?ref=1',
    title: 'Linked story',
    siteName: 'Example',
    author: 'Reporter',
    publishedAt: '2026-12-16T08:00:00.000Z',
    text: 'Full linked article text',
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
  };
}

function mediaList(): PostMediaData[] {
  return [
    {
      id: 'media-2',
      position: 2,
      mediaKind: 'image',
      sourceUrl: 'https://i.redd.it/c.jpeg',
      storedPath: 'reddit/images/c.jpeg',
      sha256: 'c'.repeat(64),
      width: 300,
      height: 200,
      fetchStatus: 'stored',
    },
    {
      id: 'media-0',
      position: 0,
      mediaKind: 'image',
      sourceUrl: 'https://i.redd.it/a.jpeg',
      storedPath: 'reddit/images/a.jpeg',
      sha256: 'b'.repeat(64),
      width: 1080,
      height: 720,
      fetchStatus: 'stored',
      perceptualHash: 'dhash64-v1:707373ba98f17124',
      ocrText: 'city council approves new light rail line',
      ocrConfidence: 0.96,
      localFeatures: LOCAL_FEATURES,
    },
    {
      id: 'media-1',
      position: 1,
      mediaKind: 'video',
      sourceUrl: 'https://i.redd.it/v.mp4',
      storedPath: null,
      sha256: null,
      width: 720,
      height: 480,
      fetchStatus: 'metadata_only',
    },
  ];
}

function redditItem(): RedditContentItem {
  return {
    kind: 'reddit_post',
    itemId: 'post-1',
    source: { kind: 'reddit', id: 'sub-1' },
    title: 'A Reddit post',
    url: 'https://www.reddit.com/r/ex/comments/r1/post',
    author: 'alice',
    publishedAt: published,
    material: {
      postKind: 'gallery',
      body: 'The complete stored post body, not a truncated excerpt.',
      comments: [
        {
          id: 'comment-1',
          redditId: 'rc1',
          author: 'bob',
          body: 'First collected comment',
          score: 12,
          publishedAt: new Date('2026-12-16T01:00:00.000Z'),
          parentRedditId: null,
          isOp: false,
        },
        {
          id: 'comment-2',
          redditId: 'rc2',
          author: null,
          body: 'Late, low-scored comment that must still be kept',
          score: -3,
          publishedAt: new Date('2026-12-17T03:30:00.000Z'),
          parentRedditId: 'rc1',
          isOp: true,
        },
      ],
      linkSnapshot: linkSnapshot(),
      media: mediaList(),
    },
  };
}

function rssItem(): RssContentItem {
  return {
    kind: 'rss_article',
    itemId: 'article-1',
    source: { kind: 'rss', id: 'feed-1' },
    title: 'An RSS article',
    url: 'https://news.example.com/article',
    author: null,
    publishedAt: published,
    material: {
      summary: 'Article summary',
      content: 'The full article content',
      publication: 'Example News',
    },
  };
}

describe('story-item mapper', () => {
  it('snapshots every Reddit field with ISO comment dates, link snapshot and ordered media', () => {
    const item = redditItem();
    const payload = storyItemPayloadFromContentItem(item);

    expect(payload).toEqual({
      postKind: 'gallery',
      body: 'The complete stored post body, not a truncated excerpt.',
      comments: [
        {
          id: 'comment-1',
          redditId: 'rc1',
          author: 'bob',
          body: 'First collected comment',
          score: 12,
          publishedAt: '2026-12-16T01:00:00.000Z',
          parentRedditId: null,
          isOp: false,
        },
        {
          id: 'comment-2',
          redditId: 'rc2',
          author: null,
          body: 'Late, low-scored comment that must still be kept',
          score: -3,
          publishedAt: '2026-12-17T03:30:00.000Z',
          parentRedditId: 'rc1',
          isOp: true,
        },
      ],
      linkSnapshot: linkSnapshot(),
      media: [mediaList()[1], mediaList()[2], mediaList()[0]],
    });
    if (!('comments' in payload)) {
      throw new Error('expected a Reddit payload');
    }
    if (payload.comments[0].publishedAt !== '2026-12-16T01:00:00.000Z') {
      throw new Error('expected ISO comment timestamp');
    }
  });

  it('clones link snapshot and media so later content mutation cannot alter the payload', () => {
    const item = redditItem();
    const payload = storyItemPayloadFromContentItem(item);
    expect(payload).not.toBe(item.material);
    if (!('linkSnapshot' in payload) || payload.linkSnapshot === null) {
      throw new Error('expected a Reddit payload');
    }
    expect(payload.linkSnapshot).not.toBe(item.material.linkSnapshot);
    expect(payload.media[0]).not.toBe(item.material.media[1]);

    item.material.linkSnapshot!.title = 'mutated';
    item.material.linkSnapshot!.images[0].caption = 'mutated';
    item.material.media[1].sourceUrl = 'https://mutated';
    item.material.comments[0].body = 'mutated comment';
    item.material.body = 'mutated body';

    const fresh = storyItemPayloadFromContentItem(redditItem());
    expect(payload).toEqual(fresh);
  });

  it('maps RSS payload with the article URL as link and no link snapshot or media', () => {
    const payload = storyItemPayloadFromContentItem(rssItem());
    expect(payload).toEqual({
      summary: 'Article summary',
      content: 'The full article content',
      publication: 'Example News',
      link: 'https://news.example.com/article',
      linkSnapshot: null,
      media: [],
    });
  });

  it('keeps a null RSS content value', () => {
    const item = rssItem();
    item.material.content = null;
    const payload = storyItemPayloadFromContentItem(item);
    expect('content' in payload && payload.content).toBeNull();
  });

  it('reconstructs a grouping-compatible ContentItem from a stored Reddit story item', () => {
    const original = redditItem();
    const storyItem = new StoryItem(
      'channel-1',
      'story-1',
      'reddit_post',
      'post-1',
      'reddit',
      'sub-1',
      'AskReddit',
      original.title,
      original.url,
      original.publishedAt,
      storyItemPayloadFromContentItem(original),
      0,
      'story-item-1',
      added,
    );
    storyItem.author = original.author;

    const reconstructed = contentItemFromStoryItem(storyItem);
    expect(reconstructed).toEqual({
      ...original,
      material: {
        ...original.material,
        media: [
          original.material.media[1],
          original.material.media[2],
          original.material.media[0],
        ],
      },
    });
    if (reconstructed.kind !== 'reddit_post') {
      throw new Error('expected reddit item');
    }
    expect(reconstructed.material.comments[0].publishedAt).toBeInstanceOf(Date);
    expect(reconstructed.material.comments[0].publishedAt.toISOString()).toBe(
      '2026-12-16T01:00:00.000Z',
    );
    expect(reconstructed.material.media[0].perceptualHash).toBe(
      'dhash64-v1:707373ba98f17124',
    );
    expect(reconstructed.material.media[0].ocrText).toBe(
      'city council approves new light rail line',
    );
    expect(reconstructed.material.media[0].ocrConfidence).toBe(0.96);
    expect(reconstructed.material.media[0].localFeatures).toBe(LOCAL_FEATURES);
  });

  it('reconstructs an RSS ContentItem from a stored story item', () => {
    const original = rssItem();
    const payload: StoryItemPayload = storyItemPayloadFromContentItem(original);
    const storyItem = new StoryItem(
      'channel-1',
      'story-1',
      'rss_article',
      'article-1',
      'rss',
      'feed-1',
      'Example News',
      original.title,
      original.url,
      original.publishedAt,
      payload,
      0,
      'story-item-2',
      added,
    );
    storyItem.author = original.author;

    const reconstructed = contentItemFromStoryItem(storyItem);
    expect(reconstructed).toEqual(original);
  });
});
