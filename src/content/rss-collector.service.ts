import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityManager, EntityRepository } from '@mikro-orm/postgresql';
import { ConfigService } from '@nestjs/config';
import { RssFeed } from './entities/rss-feed.entity';
import { Article } from './entities/article.entity';
import { ArticleSource } from './entities/article-source.entity';
import { RssFeedSchema } from '../infrastructure/database/schemas/content.schema';
import { ClaimLease, ClaimStore } from '../infrastructure/lease/claim-lease';
import { SafeHttpClient, SafeHttpResult } from './safe-http.client';
import { parseRssFeed, ParsedRssItem } from './rss-feed.parser';
import { canonicalizeUrl, InvalidUrlError } from './url-canonicalizer';
import { isUniqueViolation } from '../infrastructure/database/errors';
import { createServiceLogger } from '../infrastructure/logging/logging.module';

export const DEFAULT_RSS_FETCH_TIMEOUT_MS = 15_000;
export const DEFAULT_RSS_MAX_BYTES = 2_000_000;
export const RSS_ITEMS_PER_FETCH = 50;
export const RSS_RAW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RSS_MAX_STORED_TEXT_CHARS = 20_000;
export const RSS_FAILURE_COOLDOWN_BASE_MS = 5 * 60 * 1000;
export const RSS_FAILURE_COOLDOWN_MAX_MS = 6 * 60 * 60 * 1000;
export const RSS_CLAIM_TICK_MS = 30 * 1000;
export const RSS_FETCH_RUN_CAP_MS = 2 * 60 * 1000;
const RSS_ACCEPT_HEADER =
  'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1';
const STORE_RETRIES = 3;

export interface RssCollectOptions {
  force?: boolean;
}

export type RssCollectionStatus =
  'collected' | 'not_modified' | 'skipped' | 'failed';

export interface RssCollectionResult {
  status: RssCollectionStatus;
  articlesStored: number;
  reason?: 'cooldown' | 'claim_held';
  error?: string;
}

interface PreparedArticle {
  canonicalUrl: string;
  guid: string;
  originalUrl: string;
  title: string;
  summary: string;
  content: string | null;
  author: string | null;
  publishedAt: Date;
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function canonicalGuidFallback(guid: string): string | null {
  const trimmed = guid.trim();
  if (!trimmed) return null;
  try {
    return canonicalizeUrl(trimmed);
  } catch (err: unknown) {
    if (err instanceof InvalidUrlError) return trimmed;
    throw err;
  }
}

@Injectable()
export class RssCollectorService {
  private readonly logger = createServiceLogger(RssCollectorService.name);
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  // The locked rss_feed row has no failure counter; one pipeline worker owns
  // these streaks, so a retry in the same process backs off exponentially.
  private readonly failureStreaks = new Map<string, number>();

  constructor(
    @InjectRepository(RssFeedSchema)
    private readonly feedRepo: EntityRepository<RssFeed>,
    private readonly em: EntityManager,
    private readonly config: ConfigService,
    private readonly http: SafeHttpClient,
  ) {
    this.timeoutMs = this.number(
      'RSS_FETCH_TIMEOUT_MS',
      DEFAULT_RSS_FETCH_TIMEOUT_MS,
    );
    this.maxBytes = this.number('RSS_MAX_BYTES', DEFAULT_RSS_MAX_BYTES);
  }

  async collectFeed(
    feedId: string,
    options: RssCollectOptions = {},
  ): Promise<RssCollectionResult> {
    const feed = await this.feedRepo.findOne({ id: feedId });
    if (!feed) throw new NotFoundException('RSS feed not found');

    const nowMs = Date.now();
    if (
      !options.force &&
      feed.fetchCooldownUntil &&
      feed.fetchCooldownUntil.getTime() > nowMs
    ) {
      return { status: 'skipped', reason: 'cooldown', articlesStored: 0 };
    }

    const lease = await ClaimLease.take(this.claimStore(), feed.id, {
      capMs: RSS_FETCH_RUN_CAP_MS,
      tickMs: RSS_CLAIM_TICK_MS,
    });
    if (!lease) {
      return { status: 'skipped', reason: 'claim_held', articlesStored: 0 };
    }
    lease.start((reason) => {
      this.logger.warn(
        { feedId: feed.id, reason },
        'RSS fetch claim stopped before completion',
      );
    }, RSS_CLAIM_TICK_MS);

    try {
      return await this.fetchAndStore(feed);
    } finally {
      await lease.stop();
    }
  }

  private async fetchAndStore(feed: RssFeed): Promise<RssCollectionResult> {
    const headers: Record<string, string> = { Accept: RSS_ACCEPT_HEADER };
    if (feed.etag) headers['If-None-Match'] = feed.etag;
    if (feed.lastModified) {
      headers['If-Modified-Since'] = feed.lastModified;
    }

    let response: SafeHttpResult;
    try {
      response = await this.http.get(feed.url, {
        timeoutMs: this.timeoutMs,
        maxBytes: this.maxBytes,
        headers,
        maxRedirects: 3,
      });
    } catch (err: unknown) {
      return this.failFeed(feed, describeError(err), Date.now());
    }

    const nowMs = Date.now();
    if (response.status === 304) {
      this.applyFetchHeaders(feed, response, false);
      feed.lastFetchedAt = new Date(nowMs);
      feed.fetchCooldownUntil = null;
      this.failureStreaks.delete(feed.id);
      await this.em.flush();
      return { status: 'not_modified', articlesStored: 0 };
    }
    if (response.status !== 200) {
      return this.failFeed(
        feed,
        `RSS fetch returned HTTP ${response.status}`,
        nowMs,
      );
    }

    let parsed;
    try {
      parsed = parseRssFeed(response.body.toString('utf8'), {
        baseUrl: response.finalUrl,
      });
    } catch (err: unknown) {
      return this.failFeed(feed, describeError(err), nowMs);
    }

    let articlesStored = 0;
    try {
      const now = new Date(nowMs);
      for (const rawItem of parsed.items) {
        const item = this.prepareArticle(rawItem, now);
        if (!item) continue;
        const stored = await this.storeItem(feed, item, now);
        if (!stored) continue;
        articlesStored += 1;
        if (articlesStored >= RSS_ITEMS_PER_FETCH) break;
      }
    } catch (err: unknown) {
      return this.failFeed(feed, describeError(err), nowMs, articlesStored);
    }

    this.applyFetchHeaders(feed, response, true);
    feed.lastFetchedAt = new Date(nowMs);
    feed.fetchCooldownUntil = null;
    this.failureStreaks.delete(feed.id);
    await this.em.flush();
    return { status: 'collected', articlesStored };
  }

  private prepareArticle(
    raw: ParsedRssItem,
    now: Date,
  ): PreparedArticle | null {
    if (
      raw.publishedAt &&
      raw.publishedAt.getTime() < now.getTime() - RSS_RAW_WINDOW_MS
    ) {
      return null;
    }

    const rawGuid = raw.guid?.trim() ?? null;
    let canonicalUrl: string | null = null;
    if (raw.link) {
      try {
        canonicalUrl = canonicalizeUrl(raw.link);
      } catch (err: unknown) {
        if (err instanceof InvalidUrlError) return null;
        throw err;
      }
    } else if (rawGuid) {
      canonicalUrl = canonicalGuidFallback(rawGuid);
    }
    if (!canonicalUrl) return null;

    const guid = truncate(rawGuid ?? canonicalUrl, 1024);
    return {
      canonicalUrl,
      guid,
      originalUrl: (raw.link ?? rawGuid ?? canonicalUrl).trim(),
      title: raw.title,
      summary: truncate(raw.summary, RSS_MAX_STORED_TEXT_CHARS),
      content:
        raw.content === null
          ? null
          : truncate(raw.content, RSS_MAX_STORED_TEXT_CHARS),
      author: raw.author ? truncate(raw.author, 255) : null,
      publishedAt: raw.publishedAt ?? now,
    };
  }

  private async storeItem(
    feed: RssFeed,
    item: PreparedArticle,
    now: Date,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < STORE_RETRIES; attempt += 1) {
      try {
        return await this.em.transactional(async (tx) => {
          let article = await tx.findOne(Article, {
            canonicalUrl: item.canonicalUrl,
          });
          if (!article) {
            article = new Article(
              item.canonicalUrl,
              item.title,
              item.summary,
              item.content,
              feed.name,
              item.author,
              item.publishedAt,
              now,
            );
            tx.persist(article);
            await tx.flush();
          }

          const existing = await tx.findOne(ArticleSource, {
            rssFeedId: feed.id,
            $or: [{ guid: item.guid }, { articleId: article.id }],
          });
          if (existing) return false;

          const source = new ArticleSource(
            article.id,
            feed.id,
            item.guid,
            item.originalUrl,
            now,
          );
          tx.persist(source);
          await tx.flush();
          return true;
        });
      } catch (err: unknown) {
        if (!isUniqueViolation(err) || attempt === STORE_RETRIES - 1) {
          throw err;
        }
        this.logger.debug(
          { feedId: feed.id, url: item.canonicalUrl, attempt: attempt + 1 },
          'concurrent duplicate during RSS collection; retrying',
        );
      }
    }
    return false;
  }

  private async failFeed(
    feed: RssFeed,
    message: string,
    atMs: number,
    articlesStored = 0,
  ): Promise<RssCollectionResult> {
    const failures = (this.failureStreaks.get(feed.id) ?? 0) + 1;
    this.failureStreaks.set(feed.id, failures);
    const exponential = Math.min(
      RSS_FAILURE_COOLDOWN_BASE_MS * 2 ** Math.min(failures - 1, 20),
      RSS_FAILURE_COOLDOWN_MAX_MS,
    );
    feed.fetchCooldownUntil = new Date(atMs + exponential);
    await this.em.flush();
    this.logger.warn(
      { feedId: feed.id, failures, cooldownMs: exponential, error: message },
      'RSS fetch failed',
    );
    return {
      status: 'failed',
      articlesStored,
      error: message,
    };
  }

  private applyFetchHeaders(
    feed: RssFeed,
    response: SafeHttpResult,
    replaceConditional: boolean,
  ): void {
    const etag = response.headers.get('etag');
    const lastModified = response.headers.get('last-modified');
    if (replaceConditional) {
      feed.etag = etag ? truncate(etag, 1024) : null;
      feed.lastModified = lastModified;
      return;
    }
    if (etag) feed.etag = truncate(etag, 1024);
    if (lastModified) feed.lastModified = lastModified;
  }

  private claimStore(): ClaimStore {
    return {
      take: (feedId, token, staleBefore) =>
        this.feedRepo.nativeUpdate(
          {
            id: feedId,
            $or: [
              { fetchStartedAt: null },
              { fetchStartedAt: { $lt: staleBefore } },
            ],
          },
          { fetchStartedAt: new Date(), fetchClaimId: token },
        ),
      renew: (feedId, token, at) =>
        this.feedRepo.nativeUpdate(
          { id: feedId, fetchClaimId: token },
          { fetchStartedAt: at },
        ),
      release: async (feedId, token) => {
        await this.feedRepo.nativeUpdate(
          { id: feedId, fetchClaimId: token },
          { fetchStartedAt: null, fetchClaimId: null },
        );
      },
    };
  }

  private number(name: string, fallback: number): number {
    const raw = this.config.get<string>(name);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
