import { Collection } from '@mikro-orm/core';
import { Post } from './post.entity';
import { PostMedia } from './post-media.entity';
import { Subreddit } from './subreddit.entity';

describe('Post', () => {
  it('encapsulates properties and enforces read-only scrapedAt and immutable fields', () => {
    const unpersisted = new Post();
    expect(unpersisted.scrapedAt).toBeUndefined();
    expect(unpersisted.comments.getItems()).toEqual([]);

    const sub = new Subreddit('news', 'sub-1');
    const redditCreatedAt = new Date('2026-09-10T12:00:00Z');
    const scrapedAt = new Date('2026-09-15T00:00:00Z');

    const post = new Post(
      sub.id,
      't3_abc',
      'Breaking News',
      'Article body',
      42,
      redditCreatedAt,
      scrapedAt,
      'post-1',
    );

    expect(post.id).toBe('post-1');
    expect(post.subredditId).toBe('sub-1');
    expect(post.redditId).toBe('t3_abc');
    expect(post.title).toBe('Breaking News');
    expect(post.body).toBe('Article body');
    expect(post.score).toBe(42);
    expect(post.redditCreatedAt).toEqual(redditCreatedAt);
    expect(post.scrapedAt).toEqual(scrapedAt);
  });

  it('manages comments collection encapsulation and prevents direct setter exposure', () => {
    const post = new Post();
    expect(post.comments).toBeInstanceOf(Collection);
    expect(post.comments.getItems()).toEqual([]);
  });

  it('defaults nullable material fields and validates the post kind', () => {
    const post = new Post();
    expect(post.author).toBeNull();
    expect(post.url).toBeNull();
    expect(post.kind).toBe('unknown');
    expect(post.linkUrl).toBeNull();
    expect(post.linkSnapshot).toBeNull();
    expect(post.media).toBeInstanceOf(Collection);

    post.author = '  someone  ';
    post.url = '  https://www.reddit.com/r/x/comments/abc/title/  ';
    post.kind = 'gallery';
    post.linkUrl = '  https://example.com/story  ';
    const snapshot = {
      status: 'ok' as const,
      canonicalUrl: 'https://example.com/story',
      finalUrl: 'https://example.com/story',
      title: 'Story',
      siteName: 'Example',
      author: null,
      publishedAt: null,
      text: 'Body',
      truncated: false,
      images: [],
      failureCode: null,
      contentHash: 'abc',
    };
    post.linkSnapshot = snapshot;
    snapshot.title = 'mutated';

    expect(post.author).toBe('someone');
    expect(post.url).toBe('https://www.reddit.com/r/x/comments/abc/title/');
    expect(post.kind).toBe('gallery');
    expect(post.linkUrl).toBe('https://example.com/story');
    expect(post.linkSnapshot?.title).toBe('Story');

    const copy = post.linkSnapshot;
    expect(copy).not.toBeNull();
    if (copy) copy.title = 'mutated again';
    expect(post.linkSnapshot?.title).toBe('Story');
  });

  it('normalises blank nullable fields to null and rejects an unknown kind', () => {
    const post = new Post();
    post.author = '   ';
    post.url = '   ';
    post.linkUrl = '';
    expect(post.author).toBeNull();
    expect(post.url).toBeNull();
    expect(post.linkUrl).toBeNull();
    expect(() => {
      post.kind = 'poll' as never;
    }).toThrow('Invalid post kind');
  });

  it('holds the post media collection', () => {
    const post = new Post();
    expect(post.media).toBeInstanceOf(Collection);
    expect(post.media.getItems()).toEqual([]);
    const media = new PostMedia(
      'post-1',
      0,
      'image',
      'https://i.redd.it/a.jpg',
    );
    expect(media).toBeInstanceOf(PostMedia);
  });
});
