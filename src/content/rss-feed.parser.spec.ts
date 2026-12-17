import { parseRssFeed, RssParseError } from './rss-feed.parser';

describe('parseRssFeed', () => {
  it('maps an RSS 2.0 feed and its item fields', () => {
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      '<channel>',
      '<title>Example News</title>',
      '<link>https://example.com/</link>',
      '<item>',
      '<title>First story &amp; more</title>',
      '<link>https://example.com/story?utm_source=rss</link>',
      '<guid isPermaLink="false">story-1</guid>',
      '<pubDate>Tue, 17 Dec 2026 10:00:00 GMT</pubDate>',
      '<description><![CDATA[<p>Summary <strong>here</strong></p>]]></description>',
      '<content:encoded><![CDATA[<p>Full body</p>]]></content:encoded>',
      '<dc:creator>Jane Reporter</dc:creator>',
      '</item>',
      '</channel>',
      '</rss>',
    ].join('');

    expect(parseRssFeed(xml)).toEqual({
      title: 'Example News',
      items: [
        {
          guid: 'story-1',
          title: 'First story & more',
          link: 'https://example.com/story?utm_source=rss',
          summary: '<p>Summary <strong>here</strong></p>',
          content: '<p>Full body</p>',
          author: 'Jane Reporter',
          publishedAt: new Date('2026-12-17T10:00:00.000Z'),
        },
      ],
    });
  });

  it('maps an Atom feed and prefers its alternate link and published date', () => {
    const xml = [
      '<?xml version="1.0" encoding="utf-8"?>',
      '<feed xmlns="http://www.w3.org/2005/Atom">',
      '<title>Atom Journal</title>',
      '<entry>',
      '<title>Atom story</title>',
      '<link rel="self" href="https://journal.example/feed"/>',
      '<link rel="alternate" href="https://journal.example/posts/1"/>',
      '<id>tag:journal.example,2026:post-1</id>',
      '<published>2026-12-16T08:00:00Z</published>',
      '<updated>2026-12-17T09:00:00Z</updated>',
      '<summary>Short summary</summary>',
      '<content type="html">&lt;p&gt;Long body&lt;/p&gt;</content>',
      '<author><name>Sam Writer</name></author>',
      '</entry>',
      '</feed>',
    ].join('');

    expect(parseRssFeed(xml)).toEqual({
      title: 'Atom Journal',
      items: [
        {
          guid: 'tag:journal.example,2026:post-1',
          title: 'Atom story',
          link: 'https://journal.example/posts/1',
          summary: 'Short summary',
          content: '<p>Long body</p>',
          author: 'Sam Writer',
          publishedAt: new Date('2026-12-16T08:00:00.000Z'),
        },
      ],
    });
  });

  it('fills missing fields safely and skips items with no identity', () => {
    const xml = [
      '<feed xmlns="http://www.w3.org/2005/Atom">',
      '<title>Bare Feed</title>',
      '<entry><link rel="alternate" href="https://bare.example/one"/></entry>',
      '<entry><id>only-guid</id><updated>2026-12-17T09:00:00Z</updated></entry>',
      '<entry><title>No identity</title></entry>',
      '</feed>',
    ].join('');

    const parsed = parseRssFeed(xml);

    expect(parsed.title).toBe('Bare Feed');
    expect(parsed.items).toEqual([
      {
        guid: null,
        title: 'Bare Feed',
        link: 'https://bare.example/one',
        summary: '',
        content: null,
        author: null,
        publishedAt: null,
      },
      {
        guid: 'only-guid',
        title: 'Bare Feed',
        link: null,
        summary: '',
        content: null,
        author: null,
        publishedAt: new Date('2026-12-17T09:00:00.000Z'),
      },
    ]);
  });

  it('resolves relative entry links when a feed base URL is supplied', () => {
    const xml = [
      '<feed xmlns="http://www.w3.org/2005/Atom">',
      '<entry><link rel="alternate" href="/article/1"/></entry>',
      '</feed>',
    ].join('');

    const parsed = parseRssFeed(xml, {
      baseUrl: 'https://example.com/feeds/main.xml',
    });

    expect(parsed.items[0].link).toBe('https://example.com/article/1');
  });

  it('returns a null date when the feed date is unparseable', () => {
    const xml = [
      '<rss><channel><item>',
      '<title>Undated</title><link>https://example.com/undated</link>',
      '<pubDate>not a date</pubDate>',
      '</item></channel></rss>',
    ].join('');

    expect(parseRssFeed(xml).items[0].publishedAt).toBeNull();
  });

  it.each([
    ['malformed XML', '<rss><channel><title>broken</title></channel>'],
    ['an unsupported root element', '<html><body>not a feed</body></html>'],
    ['empty input', ''],
  ])('throws RssParseError for %s', (_name, xml) => {
    expect(() => parseRssFeed(xml)).toThrow(RssParseError);
  });
});
