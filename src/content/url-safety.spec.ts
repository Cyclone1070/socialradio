import {
  isPublicAddress,
  resolvePublicHttpUrl,
  UnsafeUrlError,
  type HostResolver,
} from './url-safety';

describe('isPublicAddress', () => {
  it.each([
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '172.15.255.255',
    '172.32.0.0',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
  ])('accepts the global address %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.0.0.8',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '2001:db8::1',
    '2001::1',
    '2002:7f00:1::',
    '64:ff9b::7f00:1',
    'fec0::1',
    '3fff::1',
    '100::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
  ])('rejects the non-global address %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['', 'not-an-ip', '127.0.0.256', 'example.com'])(
    'rejects the malformed address %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(false);
    },
  );
});

describe('resolvePublicHttpUrl', () => {
  it('returns the URL and every validated public address', async () => {
    const resolveHosts = jest.fn(() =>
      Promise.resolve([
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      ]),
    );

    const result = await resolvePublicHttpUrl(
      'https://example.com/story',
      resolveHosts,
    );

    expect(result.url.toString()).toBe('https://example.com/story');
    expect(result.addresses).toEqual([
      '93.184.216.34',
      '2606:2800:220:1:248:1893:25c8:1946',
    ]);
    expect(resolveHosts).toHaveBeenCalledWith('example.com');
  });

  it('accepts a literal public IP without a DNS lookup', async () => {
    const resolveHosts = jest.fn(() => Promise.resolve([]));

    const result = await resolvePublicHttpUrl(
      'http://8.8.8.8/dns-query',
      resolveHosts,
    );

    expect(result.addresses).toEqual(['8.8.8.8']);
    expect(resolveHosts).not.toHaveBeenCalled();
  });

  it('unwraps an IPv6 literal before validating it', async () => {
    const resolveHosts = jest.fn(() => Promise.resolve([]));

    const result = await resolvePublicHttpUrl(
      'http://[2606:4700:4700::1111]/',
      resolveHosts,
    );

    expect(result.addresses).toEqual(['2606:4700:4700::1111']);
    expect(resolveHosts).not.toHaveBeenCalled();
  });

  it.each([
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest/meta-data',
  ])('rejects the non-public literal target %s without DNS', async (raw) => {
    const resolveHosts = jest.fn(() => Promise.resolve([]));

    await expect(resolvePublicHttpUrl(raw, resolveHosts)).rejects.toThrow(
      UnsafeUrlError,
    );
    expect(resolveHosts).not.toHaveBeenCalled();
  });

  it('rejects a hostname when any resolved address is non-public', async () => {
    const resolveHosts: HostResolver = () =>
      Promise.resolve([
        { address: '93.184.216.34', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ]);

    await expect(
      resolvePublicHttpUrl('https://example.com/story', resolveHosts),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it('rejects localhost when it resolves to loopback', async () => {
    const resolveHosts: HostResolver = () =>
      Promise.resolve([{ address: '127.0.0.1', family: 4 }]);

    await expect(
      resolvePublicHttpUrl('http://localhost:8080/admin', resolveHosts),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it('rejects hostnames that resolve to no addresses', async () => {
    const resolveHosts: HostResolver = () => Promise.resolve([]);

    await expect(
      resolvePublicHttpUrl('https://empty.example/', resolveHosts),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it('wraps DNS lookup failures as unsafe URLs', async () => {
    const resolveHosts: HostResolver = () =>
      Promise.reject(new Error('ENOTFOUND'));

    await expect(
      resolvePublicHttpUrl('https://missing.example/', resolveHosts),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it.each([
    'ftp://example.com/file',
    'file:///etc/passwd',
    'https://',
    'not a url',
  ])('rejects the invalid target %s before DNS', async (raw) => {
    const resolveHosts = jest.fn(() =>
      Promise.resolve([{ address: '93.184.216.34', family: 4 }]),
    );

    await expect(resolvePublicHttpUrl(raw, resolveHosts)).rejects.toThrow(
      UnsafeUrlError,
    );
    expect(resolveHosts).not.toHaveBeenCalled();
  });
});
