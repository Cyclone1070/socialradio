import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export interface HostAddress {
  address: string;
  family: number;
}

export type HostResolver = (hostname: string) => Promise<HostAddress[]>;

export interface ResolvedPublicHttpUrl {
  url: URL;
  addresses: string[];
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

/**
 * Only genuinely global unicast addresses are accepted. ipaddr.js classifies
 * documentation, benchmarking, NAT64/6to4/Teredo, site-local and mapped
 * loopback/private ranges as something other than unicast. IPv4-mapped public
 * literals are checked as their IPv4 equivalent.
 */
export function isPublicAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed.kind() === 'ipv6') {
    const ipv6 = parsed as ipaddr.IPv6;
    if (ipv6.isIPv4MappedAddress()) {
      return ipv6.toIPv4Address().range() === 'unicast';
    }
    return ipv6.range() === 'unicast';
  }
  return parsed.range() === 'unicast';
}

export const lookupHostAddresses: HostResolver = (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeUrlError(`Not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError(`Only http and https URLs are allowed: ${raw}`);
  }
  return url;
}

export async function resolvePublicHttpUrl(
  raw: string,
  resolveHosts: HostResolver = lookupHostAddresses,
): Promise<ResolvedPublicHttpUrl> {
  const url = parseHttpUrl(raw);
  const hostname =
    url.hostname.startsWith('[') && url.hostname.endsWith(']')
      ? url.hostname.slice(1, -1)
      : url.hostname;

  if (isIP(hostname) !== 0) {
    if (!isPublicAddress(hostname)) {
      throw new UnsafeUrlError(`Refusing non-public address ${hostname}`);
    }
    return { url, addresses: [hostname] };
  }

  let resolved: HostAddress[];
  try {
    resolved = await resolveHosts(hostname);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new UnsafeUrlError(`Could not resolve ${hostname}: ${message}`);
  }

  const addresses = [...new Set(resolved.map((entry) => entry.address))];
  if (addresses.length === 0) {
    throw new UnsafeUrlError(`Could not resolve ${hostname} to any address`);
  }
  for (const address of addresses) {
    if (!isPublicAddress(address)) {
      throw new UnsafeUrlError(
        `Refusing non-public address ${address} for ${hostname}`,
      );
    }
  }
  return { url, addresses };
}
