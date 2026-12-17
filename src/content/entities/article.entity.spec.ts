import { Article } from './article.entity';

describe('Article entity', () => {
  const when = new Date('2026-12-17T10:00:00.000Z');

  it('normalizes its stored fields', () => {
    const article = new Article(
      ' https://example.com/a ',
      '  Title  ',
      '  Summary  ',
      '  Body  ',
      '  Example News  ',
      '  Jane Reporter  ',
      when,
      when,
      'article-id',
    );

    expect(article.id).toBe('article-id');
    expect(article.canonicalUrl).toBe('https://example.com/a');
    expect(article.title).toBe('Title');
    expect(article.summary).toBe('Summary');
    expect(article.content).toBe('Body');
    expect(article.publicationName).toBe('Example News');
    expect(article.author).toBe('Jane Reporter');

    article.title = '  New title  ';
    article.summary = '   ';
    article.content = '   ';
    article.author = '   ';
    expect(article.title).toBe('New title');
    expect(article.summary).toBe('');
    expect(article.content).toBeNull();
    expect(article.author).toBeNull();

    article.content = null;
    article.author = null;
    expect(article.content).toBeNull();
    expect(article.author).toBeNull();
  });

  it('requires a canonical URL and publication name', () => {
    expect(
      () =>
        new Article('   ', 'Title', '', null, 'Example News', null, when, when),
    ).toThrow('Article canonicalUrl cannot be empty');
    expect(
      () =>
        new Article(
          'https://example.com/a',
          'Title',
          '',
          null,
          '   ',
          null,
          when,
          when,
        ),
    ).toThrow('Article publicationName cannot be empty');
  });

  it('keeps publication and first-seen dates as defensive copies', () => {
    const published = new Date('2026-12-16T08:00:00.000Z');
    const seen = new Date('2026-12-17T10:00:00.000Z');
    const article = new Article(
      'https://example.com/a',
      'Title',
      '',
      null,
      'Example News',
      null,
      published,
      seen,
    );
    published.setTime(0);
    seen.setTime(0);

    expect(article.publishedAt.toISOString()).toBe('2026-12-16T08:00:00.000Z');
    expect(article.firstSeenAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');

    const leaked = article.publishedAt;
    leaked.setTime(0);
    expect(article.publishedAt.toISOString()).toBe('2026-12-16T08:00:00.000Z');
  });

  it('rejects an invalid publication date', () => {
    const article = new Article(
      'https://example.com/a',
      'Title',
      '',
      null,
      'Example News',
      null,
      when,
      when,
    );
    expect(() => {
      article.publishedAt = new Date('invalid');
    }).toThrow('publishedAt must be a valid Date');
  });
});
