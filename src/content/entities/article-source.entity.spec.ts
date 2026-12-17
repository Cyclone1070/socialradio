import { ArticleSource } from './article-source.entity';

describe('ArticleSource entity', () => {
  const when = new Date('2026-12-17T10:00:00.000Z');

  it('trims and validates its identity fields', () => {
    const source = new ArticleSource(
      ' article-1 ',
      ' feed-1 ',
      ' story-1 ',
      ' https://example.com/a ',
      when,
      'source-id',
    );

    expect(source.id).toBe('source-id');
    expect(source.articleId).toBe('article-1');
    expect(source.rssFeedId).toBe('feed-1');
    expect(source.guid).toBe('story-1');
    expect(source.originalUrl).toBe('https://example.com/a');

    expect(() => new ArticleSource(' ', 'feed-1', 'guid', 'url', when)).toThrow(
      'ArticleSource articleId cannot be empty',
    );
    expect(
      () => new ArticleSource('article-1', ' ', 'guid', 'url', when),
    ).toThrow('ArticleSource rssFeedId cannot be empty');
    expect(
      () => new ArticleSource('article-1', 'feed-1', ' ', 'url', when),
    ).toThrow('ArticleSource guid cannot be empty');
    expect(
      () => new ArticleSource('article-1', 'feed-1', 'guid', ' ', when),
    ).toThrow('ArticleSource originalUrl cannot be empty');
  });

  it('copies fetchedAt defensively and lets the store default it when omitted', () => {
    const source = new ArticleSource(
      'article-1',
      'feed-1',
      'guid',
      'https://example.com/a',
    );
    expect(source.fetchedAt).toBeUndefined();

    source.fetchedAt = when;
    when.setTime(0);
    expect(source.fetchedAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    const leaked = source.fetchedAt;
    leaked.setTime(0);
    expect(source.fetchedAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');

    expect(() => {
      source.fetchedAt = new Date('invalid');
    }).toThrow('fetchedAt must be a valid Date');
  });
});
