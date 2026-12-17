import { MockAgent } from 'undici';
import {
  createPinnedLookup,
  SafeFetchError,
  SafeHttpClient,
} from './safe-http.client';
import type { HostAddress, HostResolver } from './url-safety';

describe('createPinnedLookup', () => {
  const pinned = new Map<string, HostAddress[]>([
    [
      'example.com',
      [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      ],
    ],
  ]);

  it('returns the validated address for a single lookup', () => {
    const lookup = createPinnedLookup(pinned);
    let outcome: {
      error: Error | null;
      address: unknown;
      family: number | undefined;
    };

    lookup('example.com', {}, (error, address, family) => {
      outcome = { error, address, family };
    });

    expect(outcome!.error).toBeNull();
    expect(outcome!.address).toBe('93.184.216.34');
    expect(outcome!.family).toBe(4);
  });

  it('returns all validated addresses when the caller asks for all', () => {
    const lookup = createPinnedLookup(pinned);
    let outcome: { error: Error | null; addresses: unknown };

    lookup('example.com', { all: true }, (error, addresses) => {
      outcome = { error, addresses };
    });

    expect(outcome!.error).toBeNull();
    expect(outcome!.addresses).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);
  });

  it('refuses a hostname that was not validated', () => {
    const lookup = createPinnedLookup(pinned);
    let outcome: { error: Error | null; address: unknown };

    lookup('unvalidated.example', {}, (error, address) => {
      outcome = { error, address };
    });

    expect(outcome!.error).toBeInstanceOf(Error);
    expect(outcome!.error?.message).toContain('No pinned address');
  });
});

describe('SafeHttpClient', () => {
  const PUBLIC_ADDRESSES: HostAddress[] = [
    { address: '93.184.216.34', family: 4 },
  ];

  let mockAgent: MockAgent;
  let resolveHosts: jest.MockedFunction<HostResolver>;
  let client: SafeHttpClient;

  beforeEach(() => {
    mockAgent = new MockAgent();
    mockAgent.disableNetConnect();
    resolveHosts = jest.fn<Promise<HostAddress[]>, [hostname: string]>(() =>
      Promise.resolve(PUBLIC_ADDRESSES),
    );
    client = new SafeHttpClient({
      resolveHosts,
      dispatcherFactory: () => ({
        dispatcher: mockAgent,
        dispose: () => undefined,
      }),
    });
  });

  it('performs a bounded GET and forwards conditional headers', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({
        path: '/feed',
        method: 'GET',
        headers: (headers) =>
          headers['if-none-match'] === '"v1"' &&
          headers['if-modified-since'] === 'Wed, 16 Dec 2026 10:00:00 GMT',
      })
      .reply(200, '<rss/>', {
        headers: {
          'content-type': 'application/rss+xml',
          etag: '"v2"',
          'last-modified': 'Thu, 17 Dec 2026 10:00:00 GMT',
        },
      });

    const result = await client.get('https://example.com/feed', {
      timeoutMs: 1000,
      maxBytes: 1024,
      headers: {
        'If-None-Match': '"v1"',
        'If-Modified-Since': 'Wed, 16 Dec 2026 10:00:00 GMT',
      },
    });

    expect(result.status).toBe(200);
    expect(result.finalUrl).toBe('https://example.com/feed');
    expect(result.redirects).toBe(0);
    expect(result.body.toString()).toBe('<rss/>');
    expect(result.headers.get('etag')).toBe('"v2"');
    expect(result.headers.get('content-type')).toBe('application/rss+xml');
    expect(resolveHosts).toHaveBeenCalledWith('example.com');
  });

  it('returns a 304 response without treating its empty body as an error', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/feed', method: 'GET' })
      .reply(304, '', { headers: { etag: '"v1"' } });

    const result = await client.get('https://example.com/feed', {
      timeoutMs: 1000,
      maxBytes: 1024,
    });

    expect(result.status).toBe(304);
    expect(result.body.length).toBe(0);
    expect(result.headers.get('etag')).toBe('"v1"');
  });

  it('follows a manual redirect and revalidates the redirect host', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/start', method: 'GET' })
      .reply(302, '', {
        headers: { location: 'https://redirect.example/final' },
      });
    mockAgent
      .get('https://redirect.example')
      .intercept({ path: '/final', method: 'GET' })
      .reply(200, 'final body');

    const result = await client.get('https://example.com/start', {
      timeoutMs: 1000,
      maxBytes: 1024,
    });

    expect(result.status).toBe(200);
    expect(result.finalUrl).toBe('https://redirect.example/final');
    expect(result.redirects).toBe(1);
    expect(result.body.toString()).toBe('final body');
    expect(resolveHosts.mock.calls.map(([hostname]) => hostname)).toEqual([
      'example.com',
      'redirect.example',
    ]);
  });

  it('refuses a redirect to a non-public target before fetching it', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/start', method: 'GET' })
      .reply(302, '', {
        headers: { location: 'http://127.0.0.1/private' },
      });

    await expect(
      client.get('https://example.com/start', {
        timeoutMs: 1000,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'unsafe_url' });
    expect(resolveHosts).toHaveBeenCalledTimes(1);
  });

  it('stops after the third manual redirect', async () => {
    const origin = mockAgent.get('https://example.com');
    origin
      .intercept({ path: '/1', method: 'GET' })
      .reply(302, '', { headers: { location: '/2' } });
    origin
      .intercept({ path: '/2', method: 'GET' })
      .reply(302, '', { headers: { location: '/3' } });
    origin
      .intercept({ path: '/3', method: 'GET' })
      .reply(302, '', { headers: { location: '/4' } });
    origin
      .intercept({ path: '/4', method: 'GET' })
      .reply(302, '', { headers: { location: '/5' } });

    await expect(
      client.get('https://example.com/1', {
        timeoutMs: 1000,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'too_many_redirects' });
    expect(resolveHosts).toHaveBeenCalledTimes(4);
  });

  it('rejects a response body over the configured cap', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/big', method: 'GET' })
      .reply(200, '123456');

    const attempt = client.get('https://example.com/big', {
      timeoutMs: 1000,
      maxBytes: 5,
    });

    await expect(attempt).rejects.toBeInstanceOf(SafeFetchError);
    await expect(attempt).rejects.toMatchObject({ code: 'body_too_large' });
  });

  it('aborts a request that exceeds the hard timeout', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/slow', method: 'GET' })
      .reply(200, 'late')
      .delay(150);

    await expect(
      client.get('https://example.com/slow', {
        timeoutMs: 20,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });

  it('rejects a non-http(s) URL before any fetch', async () => {
    await expect(
      client.get('ftp://example.com/feed', {
        timeoutMs: 1000,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'unsafe_url' });
    expect(resolveHosts).not.toHaveBeenCalled();
  });

  it('reports a redirect response without a location as invalid', async () => {
    mockAgent
      .get('https://example.com')
      .intercept({ path: '/redirect', method: 'GET' })
      .reply(302, '');

    await expect(
      client.get('https://example.com/redirect', {
        timeoutMs: 1000,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({ code: 'invalid_redirect' });
  });
});
