import { isIP, type LookupFunction } from 'node:net';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { Agent, fetch, type Dispatcher } from 'undici';
import {
  lookupHostAddresses,
  resolvePublicHttpUrl,
  UnsafeUrlError,
  type HostAddress,
  type HostResolver,
} from './url-safety';

const DEFAULT_USER_AGENT = 'SocialRadio/1.0';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const REDIRECT_LIMIT = 3;

export type SafeFetchErrorCode =
  | 'unsafe_url'
  | 'invalid_redirect'
  | 'too_many_redirects'
  | 'body_too_large'
  | 'timeout'
  | 'network_error';

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SafeFetchError';
  }
}

export interface SafeHttpHeaders {
  get(name: string): string | null;
}

export interface SafeHttpResult {
  status: number;
  headers: SafeHttpHeaders;
  body: Buffer;
  finalUrl: string;
  redirects: number;
}

export interface SafeHttpRequestOptions {
  timeoutMs: number;
  maxBytes: number;
  headers?: Record<string, string>;
  maxRedirects?: number;
}

export interface DispatcherLease {
  dispatcher: Dispatcher;
  dispose: () => Promise<void> | void;
}

export type SafeHttpDispatcherFactory = (
  pinnedByHost: Map<string, HostAddress[]>,
) => DispatcherLease;

export interface SafeHttpClientOptions {
  resolveHosts?: HostResolver;
  dispatcherFactory?: SafeHttpDispatcherFactory;
}

function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

/**
 * A lookup callback for undici that can only return addresses the safety
 * check already approved for that hostname. The URL hostname stays the TLS
 * SNI and Host header; only the TCP target is pinned.
 */
export function createPinnedLookup(
  pinnedByHost: Map<string, HostAddress[]>,
): LookupFunction {
  return (hostname, options, callback) => {
    const addresses = pinnedByHost.get(normalizeHostname(hostname));
    if (!addresses || addresses.length === 0) {
      const error = Object.assign(
        new Error(`No pinned address for ${hostname}`),
        { code: 'ENOTFOUND' },
      );
      callback(error, options.all ? [] : '', undefined);
      return;
    }
    if (options.all) {
      callback(null, addresses);
      return;
    }
    const first = addresses[0];
    callback(null, first.address, first.family);
  };
}

const defaultDispatcherFactory: SafeHttpDispatcherFactory = (pinnedByHost) => {
  const agent = new Agent({
    connect: { lookup: createPinnedLookup(pinnedByHost) },
  });
  return { dispatcher: agent, dispose: () => agent.close() };
};

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error('Request aborted');
}

function raceWithAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function toHostAddresses(addresses: string[]): HostAddress[] {
  return addresses.map((address) => {
    const family = isIP(address);
    if (family === 0) {
      throw new SafeFetchError('unsafe_url', `Not an IP address: ${address}`);
    }
    return { address, family };
  });
}

export class SafeHttpClient {
  private readonly resolveHosts: HostResolver;
  private readonly dispatcherFactory: SafeHttpDispatcherFactory;

  constructor(options: SafeHttpClientOptions = {}) {
    this.resolveHosts = options.resolveHosts ?? lookupHostAddresses;
    this.dispatcherFactory =
      options.dispatcherFactory ?? defaultDispatcherFactory;
  }

  async get(
    rawUrl: string,
    options: SafeHttpRequestOptions,
  ): Promise<SafeHttpResult> {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.timeoutMs);
    timer.unref();

    const pinnedByHost = new Map<string, HostAddress[]>();
    let lease: DispatcherLease | null = null;
    try {
      lease = this.dispatcherFactory(pinnedByHost);
      const maxRedirects = options.maxRedirects ?? REDIRECT_LIMIT;
      const headers = {
        'user-agent': DEFAULT_USER_AGENT,
        ...(options.headers ?? {}),
      };
      let currentUrl = rawUrl;
      let redirects = 0;

      while (true) {
        const resolved = await raceWithAbort(
          resolvePublicHttpUrl(currentUrl, this.resolveHosts),
          controller.signal,
        );
        if (resolved.url.username || resolved.url.password) {
          throw new SafeFetchError(
            'unsafe_url',
            'URLs with embedded credentials are not allowed',
          );
        }
        pinnedByHost.set(
          normalizeHostname(resolved.url.hostname),
          toHostAddresses(resolved.addresses),
        );

        const response = await fetch(resolved.url, {
          method: 'GET',
          redirect: 'manual',
          headers,
          signal: controller.signal,
          dispatcher: lease.dispatcher,
        });

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get('location');
          await response.body?.cancel();
          if (!location) {
            throw new SafeFetchError(
              'invalid_redirect',
              `Redirect from ${resolved.url.href} has no Location header`,
            );
          }
          if (redirects >= maxRedirects) {
            throw new SafeFetchError(
              'too_many_redirects',
              `More than ${maxRedirects} redirects for ${rawUrl}`,
            );
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, resolved.url);
          } catch {
            throw new SafeFetchError(
              'invalid_redirect',
              `Redirect from ${resolved.url.href} has an invalid Location`,
            );
          }
          redirects += 1;
          currentUrl = nextUrl.toString();
          continue;
        }

        const body = await this.readBody(
          response,
          options.maxBytes,
          controller.signal,
        );
        return {
          status: response.status,
          headers: response.headers,
          body,
          finalUrl: resolved.url.toString(),
          redirects,
        };
      }
    } catch (err: unknown) {
      if (timedOut) {
        throw new SafeFetchError(
          'timeout',
          `Request timed out after ${options.timeoutMs}ms`,
        );
      }
      if (err instanceof SafeFetchError) throw err;
      if (err instanceof UnsafeUrlError) {
        throw new SafeFetchError('unsafe_url', err.message);
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new SafeFetchError('network_error', message);
    } finally {
      clearTimeout(timer);
      if (lease) {
        await Promise.resolve(lease.dispose()).catch(() => undefined);
      }
    }
  }

  private async readBody(
    response: Awaited<ReturnType<typeof fetch>>,
    maxBytes: number,
    signal: AbortSignal,
  ): Promise<Buffer> {
    // undici types `Response.body` as a non-generic stream, so name the byte
    // stream here; the reader still enforces the byte cap while reading.
    const body = response.body as WebReadableStream<Uint8Array> | null;
    if (!body) return Buffer.alloc(0);
    const reader = body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await raceWithAbort(reader.read(), signal);
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          throw new SafeFetchError(
            'body_too_large',
            `Response body exceeds ${maxBytes} bytes`,
          );
        }
        chunks.push(Buffer.from(value));
      }
    } catch (err: unknown) {
      await reader.cancel().catch(() => undefined);
      throw err;
    }
    return Buffer.concat(chunks, total);
  }
}
