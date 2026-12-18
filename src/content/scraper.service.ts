import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import {
  EntityRepository,
  EntityManager,
  FilterQuery,
} from '@mikro-orm/postgresql';
import { randomUUID } from 'crypto';
import { Subreddit } from './entities/subreddit.entity';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { PostMedia } from './entities/post-media.entity';
import {
  SubredditSchema,
  PostSchema,
} from '../infrastructure/database/schemas/content.schema';
import { RedditScraperService } from './reddit-scraper.service';
import {
  RedditMaterialService,
  type PreparedRedditMaterial,
} from './reddit-material.service';
import { createServiceLogger } from '../infrastructure/logging/logging.module';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from '../infrastructure/database/errors';
import { ClaimLease, ClaimStore } from '../infrastructure/lease/claim-lease';
import type { CommentSort } from './types/subreddit.types';
import { redditPostRemovalReason } from './reddit-post-gate';
import { canonicalizeUrl } from './url-canonicalizer';

type FetchedPage = Awaited<ReturnType<RedditScraperService['fetchTopPosts']>>;
type FetchedPost = FetchedPage['posts'][number];
type FetchedComment = Awaited<
  ReturnType<RedditScraperService['fetchPostComments']>
>[number];

export interface ScrapeSubredditResult {
  scrapedPostsCount: number;
  /** The walk stopped because the fetcher/network failed, so a retry is worth it. */
  failed?: boolean;
  /** The subreddit's own claim was held by another run, so this job must retry. */
  claimHeld?: boolean;
}

// A run renews its claim on this beat. Three missed beats mean the run is gone -
// crashed, or wedged hard enough that nothing ticks - and the claim may be taken.
export const CLAIM_TICK_MS = 30 * 1000;
export const CLAIM_LEASE_MS = 3 * CLAIM_TICK_MS;

// Hard ceiling on one run. On reaching it the run stops itself AND stops renewing,
// so a run that would never finish frees its subreddit instead of holding it.
export const RUN_CAP_MS = 30 * 60 * 1000;

// The walk considers at most this many top-week candidates, duplicates included.
export const SCRAPE_CANDIDATE_LIMIT = 100;
// It stops as soon as this many candidates pass the word guard and are stored.
export const SCRAPE_SAVE_LIMIT = 20;

// A post needs at least this many words across its comments to be kept. Keep in
// sync with reddit-fetcher's DEFAULT_COMMENT_WORD_GOAL.
export const MIN_COMMENT_WORDS = 3_000;

// Cooldown applied after a scrape that yielded 0 new posts
const SCRAPE_COOLDOWN_MS = 2 * 60 * 60 * 1000;

// One window knob: how old a scrape may be before the feed is stale, and
// how old posts must be before the retention purge drops them.
// (The fetcher serves a week of Reddit listings — t=week — so 7 days is
// exactly one pool: a stale sub re-scrapes the same window the purge kept.)
export const SCRAPE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class ScraperService {
  constructor(
    @InjectRepository(SubredditSchema)
    private readonly subredditRepo: EntityRepository<Subreddit>,
    @InjectRepository(PostSchema)
    private readonly postRepo: EntityRepository<Post>,
    private readonly em: EntityManager,
    private readonly redditScraperService: RedditScraperService,
    private readonly redditMaterialService: RedditMaterialService,
  ) {}

  private readonly logger = createServiceLogger(ScraperService.name);

  /** Creates the subreddit row without scraping, for callers that need the id. */
  async ensureSubreddit(subredditName: string): Promise<Subreddit> {
    return this.findOrCreateSubreddit(subredditName);
  }

  /**
   * Removes a source. Posts and comments cascade with the row; a slot that still
   * points at it makes the database refuse the delete and is reported as 409.
   */
  async deleteSubreddit(subredditName: string): Promise<boolean> {
    const seed = new Subreddit();
    seed.name = subredditName;
    const subreddit = await this.subredditRepo.findOne({ name: seed.name });
    if (!subreddit) return false;
    try {
      await this.subredditRepo.nativeDelete({ id: subreddit.id });
    } catch (err: unknown) {
      if (isForeignKeyViolation(err)) {
        throw new ConflictException(
          'Subreddit is attached to a line-up slot; remove it from the line-up first',
        );
      }
      throw err;
    }
    return true;
  }

  /**
   * Changes how comments are ordered for future scrapes of this source. Stored
   * posts are not re-fetched; the new order applies to posts collected next.
   */
  async setSubredditCommentSort(
    subredditName: string,
    commentSort: CommentSort,
  ): Promise<Subreddit | null> {
    const seed = new Subreddit();
    seed.name = subredditName;
    const subreddit = await this.subredditRepo.findOne({ name: seed.name });
    if (!subreddit) return null;
    subreddit.commentSort = commentSort;
    await this.em.flush();
    return subreddit;
  }

  async scrapeSubreddit(
    subredditName: string,
    force = false,
  ): Promise<ScrapeSubredditResult> {
    // One id per run so every line of a walk is one grep.
    const scrapeId = randomUUID();
    const startMs = Date.now();

    const subreddit = await this.findOrCreateSubreddit(subredditName);
    const blocked = this.isScrapeBlocked(subreddit, force);
    if (blocked) {
      this.logger.warn(
        { sub: subredditName, reason: blocked },
        'scrape skipped',
      );
      return { scrapedPostsCount: 0 };
    }
    this.logger.info({ scrapeId, sub: subredditName }, 'scrape starting');
    // Claim it in one statement: whoever's UPDATE matches a row owns the run, so
    // two runs cannot both start. A claim is free, or stale by more than the lease
    // window - which is how a run that died without releasing gets taken over.
    const lease = await ClaimLease.take(this.claimStore(), subreddit.id, {
      capMs: RUN_CAP_MS,
      tickMs: CLAIM_TICK_MS,
      leaseMs: CLAIM_LEASE_MS,
    });
    if (!lease) {
      this.logger.warn(
        { scrapeId, sub: subredditName },
        'scrape skipped: another run holds the claim',
      );
      return { scrapedPostsCount: 0, claimHeld: true };
    }
    lease.start((reason) => {
      this.logger.warn(
        { scrapeId, sub: subredditName, stopReason: reason },
        reason === 'time-cap'
          ? 'scrape reached its time cap - stopping after the current post'
          : 'claim taken by another run - stopping',
      );
    }, CLAIM_TICK_MS);

    try {
      let savedCount = 0;
      let consideredCount = 0;
      let removedPostCount = 0;
      let pageCount = 0;
      let cursor: string | null = null;
      let prevFirstPostId: string | null = null;
      let stopReason = '';
      let fetchFailed = false;
      let commentFetchFailed = false;

      while (true) {
        let page;
        try {
          page = await this.redditScraperService.fetchTopPosts(subredditName, {
            limit: SCRAPE_CANDIDATE_LIMIT,
            ...(cursor ? { after: cursor } : {}),
          });
        } catch (err) {
          stopReason = 'fetch-fail';
          fetchFailed = true;
          this.logger.error(
            {
              scrapeId,
              sub: subredditName,
              page: pageCount + 1,
              cursor,
              stopReason,
              err: err instanceof Error ? err : new Error(String(err)),
            },
            'page fetch failed — stopping the walk',
          );
          break;
        }
        pageCount++;
        const { posts: rawPosts, isInvalid, after } = page;
        if (isInvalid) {
          stopReason = 'is-invalid';
          this.logger.warn(
            { scrapeId, sub: subredditName, stopReason },
            'subreddit invalid — deleting row',
          );
          try {
            await this.subredditRepo.nativeDelete({ id: subreddit.id });
          } catch (err: unknown) {
            if (isForeignKeyViolation(err)) {
              throw new ConflictException(
                'Subreddit is attached to a line-up slot; remove it from the line-up first',
              );
            }
            throw err;
          }
          return { scrapedPostsCount: 0 };
        }
        this.logger.debug(
          {
            scrapeId,
            sub: subredditName,
            page: pageCount,
            cursor,
            viable: rawPosts.length,
            considered: consideredCount,
            removed: removedPostCount,
            saved: savedCount,
          },
          'walk page fetched',
        );

        for (const rawPost of rawPosts) {
          if (lease.shouldStop) {
            stopReason = lease.stopReason ?? 'claim-lost';
            break;
          }
          if (savedCount >= SCRAPE_SAVE_LIMIT) {
            stopReason = 'saved-20';
            break;
          }
          if (consideredCount >= SCRAPE_CANDIDATE_LIMIT) {
            stopReason = 'considered-100';
            break;
          }
          // Duplicates and word-guard rejects still consume the candidate budget.
          consideredCount += 1;

          const removalReason = redditPostRemovalReason(rawPost);
          if (removalReason) {
            removedPostCount += 1;
            this.logger.warn(
              {
                scrapeId,
                sub: subredditName,
                postId: rawPost.id,
                reason: removalReason,
              },
              'post deleted or removed — skipping before comments',
            );
            continue;
          }

          const exists = await this.postRepo.findOne({
            redditId: rawPost.id,
          });
          if (exists) {
            this.logger.debug(
              { scrapeId, sub: subredditName, postId: rawPost.id },
              'post already in DB — dedup skip',
            );
            continue;
          }

          let rawComments;
          try {
            rawComments = await this.redditScraperService.fetchPostComments(
              subredditName,
              rawPost.id,
              { commentSort: subreddit.commentSort },
            );
          } catch (err) {
            this.logger.warn(
              {
                scrapeId,
                sub: subredditName,
                postId: rawPost.id,
                err: err instanceof Error ? err.message : String(err),
              },
              'failed to fetch post comments — skipping post',
            );
            commentFetchFailed = true;
            continue;
          }

          // Word count guard: total words across all comments must be >= 3,000.
          const totalWords = rawComments.reduce((sum, c) => {
            const body = c.body || '';
            return sum + body.split(/\s+/).filter(Boolean).length;
          }, 0);

          if (totalWords < MIN_COMMENT_WORDS) {
            this.logger.debug(
              {
                scrapeId,
                sub: subredditName,
                postId: rawPost.id,
                words: totalWords,
                threshold: MIN_COMMENT_WORDS,
              },
              'post below word guard',
            );
            continue;
          }

          const stored = await this.storePostWithComments(
            subreddit.id,
            rawPost,
            rawComments,
          );
          if (!stored) continue;
          savedCount++;
        }

        const firstPostId = rawPosts[0]?.id ?? null;
        if (firstPostId !== null && firstPostId === prevFirstPostId) {
          stopReason = 'cursor-loop-guard';
          break;
        }
        prevFirstPostId = firstPostId;

        if (
          savedCount >= SCRAPE_SAVE_LIMIT ||
          consideredCount >= SCRAPE_CANDIDATE_LIMIT ||
          !after
        ) {
          stopReason =
            stopReason ||
            (savedCount >= SCRAPE_SAVE_LIMIT
              ? 'saved-20'
              : consideredCount >= SCRAPE_CANDIDATE_LIMIT
                ? 'considered-100'
                : 'pool-exhausted');
          break;
        }
        cursor = after;
      }

      await this.cleanupOldData(subreddit.id);

      const walkFailed = fetchFailed || commentFetchFailed;
      // Only a walk that reached the end of its listing is fresh. A failed fetch
      // must leave lastScrapedAt stale so the next topic check can retry it.
      if (!walkFailed) {
        subreddit.lastScrapedAt = new Date();
        // A network failure is not "this subreddit has nothing new": retrying is
        // the point of the queue, so do not apply the empty-result cooldown.
        if (savedCount === 0) {
          subreddit.scrapeCooldownUntil = new Date(
            Date.now() + SCRAPE_COOLDOWN_MS,
          );
        }
      }
      await this.em.flush();

      this.logger.info(
        {
          scrapeId,
          sub: subredditName,
          saved: savedCount,
          considered: consideredCount,
          removed: removedPostCount,
          pages: pageCount,
          durationMs: Date.now() - startMs,
          stopReason,
        },
        'scrape walk finished',
      );

      return {
        scrapedPostsCount: savedCount,
        ...(walkFailed ? { failed: true } : {}),
      };
    } finally {
      // Ownership-scoped: if another run has already taken over, this clears
      // nothing and that run keeps its claim. A deleted row makes it a no-op.
      await lease.stop();
    }
  }

  /**
   * A post and its comments are one unit. A post stored without them is worthless
   * material, and since every later scrape skips a post it already has, it would
   * stay empty forever - so both rows commit together or neither does.
   *
   * Returns false when another run stored the same post first: losing that race
   * should cost one post, not the whole walk.
   */
  private async storePostWithComments(
    subredditId: string,
    rawPost: FetchedPost,
    rawComments: FetchedComment[],
  ): Promise<boolean> {
    const material = await this.prepareMaterialSafely(rawPost);
    try {
      await this.em.transactional(async (em) => {
        const post = new Post(
          subredditId,
          rawPost.id,
          rawPost.title,
          rawPost.selftext || '',
          rawPost.score,
          new Date(rawPost.created_utc * 1000),
        );
        post.author = rawPost.author ?? null;
        post.url = rawPost.url ?? null;
        post.kind = rawPost.kind ?? 'unknown';
        post.linkUrl = material.linkUrl;
        post.linkSnapshot = material.linkSnapshot;
        em.persist(post);
        // Flushed inside the transaction: the comments need the generated id,
        // and nothing is visible to anyone else until the unit commits.
        await em.flush();

        const mediaEntities = material.media.map((item) => {
          const media = new PostMedia(
            post.id,
            item.position,
            item.mediaKind,
            item.sourceUrl,
            item.storedPath,
            item.sha256,
            item.width,
            item.height,
            item.fetchStatus,
          );
          media.perceptualHash = item.perceptualHash ?? null;
          media.ocrText = item.ocrText ?? null;
          media.ocrConfidence = item.ocrConfidence ?? null;
          media.localFeatures = item.localFeatures ?? null;
          return media;
        });
        if (mediaEntities.length > 0) {
          em.persist(mediaEntities);
        }

        const comments = rawComments.map((rawComment) => {
          const isOp = rawComment.author === rawPost.author;
          const parentIdStr = String(rawComment.parent_id || '');
          const parentRedditId =
            parentIdStr &&
            parentIdStr !== rawPost.id &&
            !parentIdStr.startsWith('t3_')
              ? parentIdStr.replace(/^t1_/, '')
              : null;

          const comment = new Comment(
            post.id,
            rawComment.id,
            rawComment.body || '',
            rawComment.score || 0,
            parentRedditId,
            isOp,
            new Date((rawComment.created_utc || 0) * 1000),
          );
          comment.author = rawComment.author ?? null;
          return comment;
        });

        // Idempotent rather than merely new-row-shaped: a re-fetch after a dead
        // browser, or two runs overlapping, would otherwise trip the unique index
        // on comment.reddit_id and take the whole walk down with it. On conflict
        // only the fields a re-scrape legitimately changes are refreshed -
        // post_id is deliberately absent, since a comment id is unique site-wide
        // and merging it would move a comment onto whichever post reported it last.
        await em.upsertMany(Comment, comments, {
          onConflictFields: ['redditId'],
          onConflictAction: 'merge',
          onConflictMergeFields: ['score', 'body'],
        });
        if (mediaEntities.length > 0) {
          await em.flush();
        }
      });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.debug(
          { subredditId, postId: rawPost.id },
          'another run stored this post first - skipping it',
        );
        return false;
      }
      throw err;
    }
  }

  /**
   * Material capture is best-effort enrichment. Any unexpected failure is
   * logged and represented by stored failure statuses so the post is still
   * saved and the scrape does not fail.
   */
  private async prepareMaterialSafely(
    rawPost: FetchedPost,
  ): Promise<PreparedRedditMaterial> {
    try {
      return await this.redditMaterialService.prepareForPost(rawPost);
    } catch (err: unknown) {
      this.logger.warn(
        {
          postId: rawPost.id,
          err: err instanceof Error ? err.message : String(err),
        },
        'post material capture failed - storing the post with a failure status',
      );
      const kind = rawPost.kind ?? 'unknown';
      if (kind === 'link' || kind === 'reddit_link') {
        const rawTarget = rawPost.link_url?.trim() || null;
        let linkUrl: string | null = null;
        if (rawTarget) {
          try {
            linkUrl = canonicalizeUrl(rawTarget);
          } catch {
            linkUrl = rawTarget;
          }
        }
        return {
          linkUrl,
          linkSnapshot: {
            status: 'failed',
            canonicalUrl: linkUrl,
            finalUrl: null,
            title: null,
            siteName: null,
            author: null,
            publishedAt: null,
            text: null,
            truncated: false,
            images: [],
            failureCode: linkUrl ? 'extraction_failed' : 'missing_url',
            contentHash: null,
          },
          media: [],
        };
      }
      return { linkUrl: null, linkSnapshot: null, media: [] };
    }
  }

  /**
   * The row may not exist yet, and two runs can reach that moment together. So the
   * write has to tolerate losing it: whoever arrives first creates the row, and the
   * loser reads theirs back and carries on. What decides who actually walks is the
   * claim taken next, not who won the insert.
   *
   * Lookups use the name the row is stored under - the setter trims and lowercases -
   * because searching for the raw input would miss an existing row and then collide
   * with it on insert.
   */
  private async findOrCreateSubreddit(name: string): Promise<Subreddit> {
    const seed = new Subreddit();
    seed.name = name;
    const criteria = { name: seed.name };

    const existing = await this.subredditRepo.findOne(criteria);
    if (existing) return existing;

    await this.em.upsert(Subreddit, criteria, {
      onConflictFields: ['name'],
      onConflictAction: 'ignore',
    });

    const row = await this.subredditRepo.findOne(criteria);
    if (!row) {
      throw new Error(
        `subreddit ${seed.name} vanished between writing and reading it back`,
      );
    }
    return row;
  }

  /**
   * The lease's three statements, expressed as repo calls so the lease itself knows
   * nothing about the ORM. A renewal failure is logged here, where the logger lives,
   * and then rethrown: the lease decides what a missed beat means.
   */
  private claimStore(): ClaimStore {
    return {
      take: (subredditId, token, staleBefore) =>
        this.subredditRepo.nativeUpdate(
          {
            id: subredditId,
            $or: [
              { scrapeStartedAt: null },
              { scrapeStartedAt: { $lt: staleBefore } },
            ],
          },
          { scrapeStartedAt: new Date(), scrapeClaimId: token },
        ),
      renew: async (subredditId, token, at) => {
        try {
          return await this.subredditRepo.nativeUpdate(
            { id: subredditId, scrapeClaimId: token },
            { scrapeStartedAt: at },
          );
        } catch (err: unknown) {
          this.logger.warn(
            { err },
            'claim renewal failed - retrying on the next beat',
          );
          throw err;
        }
      },
      release: async (subredditId, token) => {
        await this.subredditRepo.nativeUpdate(
          { id: subredditId, scrapeClaimId: token },
          { scrapeStartedAt: null, scrapeClaimId: null },
        );
      },
    };
  }

  private isScrapeBlocked(
    subreddit: Subreddit | null,
    force: boolean,
  ): string | null {
    if (force || !subreddit) return null;
    if (
      subreddit.scrapeCooldownUntil &&
      subreddit.scrapeCooldownUntil.getTime() > Date.now()
    ) {
      return 'cooldown';
    }
    return null;
  }

  async cleanupOldData(subredditId?: string): Promise<void> {
    const cutoff = new Date(Date.now() - SCRAPE_WINDOW_MS);
    const where: FilterQuery<Post> = { scrapedAt: { $lt: cutoff } };
    if (subredditId) {
      where.subredditId = subredditId;
    }
    const count = await this.postRepo.nativeDelete(where);
    this.logger.info(
      {
        scope: subredditId ?? 'all',
        cutoffAgeDays: SCRAPE_WINDOW_MS / (24 * 60 * 60 * 1000),
        deletedCount: count,
      },
      'purged old posts',
    );
  }

  async validateSubreddit(subredditName: string): Promise<boolean> {
    return this.redditScraperService.exists(subredditName);
  }
}
