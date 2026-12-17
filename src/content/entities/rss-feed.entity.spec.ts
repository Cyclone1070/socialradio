import { RssFeed } from './rss-feed.entity';

describe('RssFeed entity', () => {
  it('trims and validates its name and URL', () => {
    const feed = new RssFeed('  Example News  ', ' https://example.com/feed ');
    expect(feed.name).toBe('Example News');
    expect(feed.url).toBe('https://example.com/feed');

    feed.name = '  World  ';
    feed.url = '  https://world.example/rss  ';
    expect(feed.name).toBe('World');
    expect(feed.url).toBe('https://world.example/rss');

    expect(() => new RssFeed('   ', 'https://example.com/feed')).toThrow(
      'RssFeed name cannot be empty',
    );
    expect(() => new RssFeed('World', '   ')).toThrow(
      'RssFeed url cannot be empty',
    );
    expect(() => {
      feed.name = '   ';
    }).toThrow('RssFeed name cannot be empty');
    expect(() => {
      feed.url = '   ';
    }).toThrow('RssFeed url cannot be empty');
  });

  it('starts with null fetch metadata and copies dates defensively', () => {
    const feed = new RssFeed('World', 'https://world.example/rss');
    expect(feed.id).toBeUndefined();
    expect(feed.lastFetchedAt).toBeNull();
    expect(feed.fetchStartedAt).toBeNull();
    expect(feed.fetchCooldownUntil).toBeNull();
    expect(feed.fetchClaimId).toBeNull();
    expect(feed.etag).toBeNull();
    expect(feed.lastModified).toBeNull();

    const when = new Date('2026-12-17T10:00:00.000Z');
    feed.lastFetchedAt = when;
    feed.fetchStartedAt = when;
    feed.fetchCooldownUntil = when;
    feed.fetchClaimId = ' claim-1 ';
    feed.etag = '  "etag-1"  ';
    feed.lastModified = '  Wed, 17 Dec 2026 10:00:00 GMT  ';
    when.setTime(0);

    expect(feed.lastFetchedAt?.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    expect(feed.fetchStartedAt?.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    expect(feed.fetchCooldownUntil?.toISOString()).toBe(
      '2026-12-17T10:00:00.000Z',
    );
    expect(feed.fetchClaimId).toBe('claim-1');
    expect(feed.etag).toBe('"etag-1"');
    expect(feed.lastModified).toBe('Wed, 17 Dec 2026 10:00:00 GMT');

    const leaked = feed.lastFetchedAt;
    leaked?.setTime(0);
    expect(feed.lastFetchedAt?.toISOString()).toBe('2026-12-17T10:00:00.000Z');

    feed.fetchClaimId = null;
    feed.etag = null;
    feed.lastModified = null;
    expect(feed.fetchClaimId).toBeNull();
    expect(feed.etag).toBeNull();
    expect(feed.lastModified).toBeNull();
    expect(() => {
      feed.fetchClaimId = '   ';
    }).toThrow('fetchClaimId must be a non-empty string or null');
  });

  it('keeps persisted ids, creation timestamps and null date resets', () => {
    const createdAt = new Date('2026-01-15T00:00:00.000Z');
    const feed = new RssFeed(
      'World',
      'https://world.example/rss',
      'feed-id',
      createdAt,
    );
    createdAt.setTime(0);
    expect(feed.id).toBe('feed-id');
    expect(feed.createdAt.toISOString()).toBe('2026-01-15T00:00:00.000Z');

    feed.lastFetchedAt = new Date('2026-06-01T00:00:00.000Z');
    feed.lastFetchedAt = null;
    feed.fetchStartedAt = null;
    feed.fetchCooldownUntil = null;
    expect(feed.lastFetchedAt).toBeNull();
    expect(feed.fetchStartedAt).toBeNull();
    expect(feed.fetchCooldownUntil).toBeNull();
  });

  it('rejects invalid fetch dates', () => {
    const feed = new RssFeed('World', 'https://world.example/rss');
    expect(() => {
      feed.lastFetchedAt = new Date('invalid');
    }).toThrow('lastFetchedAt must be a valid Date or null');
    expect(() => {
      feed.fetchStartedAt = new Date('invalid');
    }).toThrow('fetchStartedAt must be a valid Date or null');
    expect(() => {
      feed.fetchCooldownUntil = new Date('invalid');
    }).toThrow('fetchCooldownUntil must be a valid Date or null');
  });
});
