import { canonicalizeUrl, InvalidUrlError } from './url-canonicalizer';

describe('canonicalizeUrl', () => {
  it('lowercases the host and drops the fragment', () => {
    expect(canonicalizeUrl('HTTPS://Example.COM/News/Story#comments')).toBe(
      'https://example.com/News/Story',
    );
  });

  it('drops known tracking parameters and keeps meaningful query parameters', () => {
    expect(
      canonicalizeUrl(
        'https://example.com/a?utm_source=news&id=42&fbclid=abc&gclid=def&page=2',
      ),
    ).toBe('https://example.com/a?id=42&page=2');
  });

  it('matches tracking parameters case-insensitively', () => {
    expect(
      canonicalizeUrl(
        'https://example.com/a?UTM_MEDIUM=email&ref=home&Mc_Cid=1',
      ),
    ).toBe('https://example.com/a?ref=home');
  });

  it('removes the query marker when only tracking parameters remain', () => {
    expect(
      canonicalizeUrl('https://example.com/a?utm_campaign=x&fbclid=y'),
    ).toBe('https://example.com/a');
  });

  it('normalizes non-root trailing slashes but keeps the site root', () => {
    expect(canonicalizeUrl('https://example.com/news/')).toBe(
      'https://example.com/news',
    );
    expect(canonicalizeUrl('https://example.com/')).toBe(
      'https://example.com/',
    );
  });

  it('lets the URL parser normalize the default port', () => {
    expect(canonicalizeUrl('http://example.com:80/a')).toBe(
      'http://example.com/a',
    );
  });

  it.each([
    'ftp://example.com/file',
    'mailto:hello@example.com',
    'not a url',
    '/relative/path',
    '',
  ])('rejects %s', (input) => {
    expect(() => canonicalizeUrl(input)).toThrow(InvalidUrlError);
  });
});
