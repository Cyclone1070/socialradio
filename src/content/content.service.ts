import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { Subreddit } from './entities/subreddit.entity';
import { Post } from './entities/post.entity';
import { Comment } from './entities/comment.entity';
import { RssFeed } from './entities/rss-feed.entity';
import {
  SubredditSchema,
  PostSchema,
  CommentSchema,
  RssFeedSchema,
} from '../infrastructure/database/schemas/content.schema';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { RssCollectorService } from './rss-collector.service';
import { ContentContract } from './content.contract';
import { PostData, CommentData } from './types/post.types';
import { PostMedia } from './entities/post-media.entity';
import { PostMediaData } from './types/post-media.types';
import { SubredditData } from './types/subreddit.types';
import {
  ContentSlotKind,
  ContentSource,
  SourceRef,
  expectedSourceKindForSlotKind,
} from './types/source.types';

@Injectable()
export class ContentService implements ContentContract {
  constructor(
    @InjectRepository(SubredditSchema)
    private readonly subredditRepo: EntityRepository<Subreddit>,
    @InjectRepository(PostSchema)
    private readonly postRepo: EntityRepository<Post>,
    @InjectRepository(CommentSchema)
    private readonly commentRepo: EntityRepository<Comment>,
    @InjectRepository(RssFeedSchema)
    private readonly rssFeedRepo: EntityRepository<RssFeed>,
    private readonly scraperService: ScraperService,
    private readonly scrapeQueue: ScrapeQueueService,
    private readonly rssCollector: RssCollectorService,
  ) {}

  async getPostData(postId: string): Promise<PostData | null> {
    const post = await this.postRepo.findOne(
      { id: postId },
      { populate: ['media'] },
    );
    if (!post) return null;
    return this.toPostData(post);
  }

  async getPostsBySubredditIds(subredditIds: string[]): Promise<PostData[]> {
    if (subredditIds.length === 0) return [];
    const posts = await this.postRepo.find(
      { subredditId: { $in: subredditIds } },
      { populate: ['media'] },
    );
    return posts.map((post) => this.toPostData(post));
  }

  private toPostData(post: Post): PostData {
    return {
      id: post.id,
      subredditId: post.subredditId,
      redditId: post.redditId,
      title: post.title,
      body: post.body,
      score: post.score,
      author: post.author,
      url: post.url,
      publishedAt: post.redditCreatedAt,
      kind: post.kind,
      linkUrl: post.linkUrl,
      linkSnapshot: post.linkSnapshot,
      media: (post.media?.getItems() ?? []).map((media) =>
        this.toPostMediaData(media),
      ),
    };
  }

  private toPostMediaData(media: PostMedia): PostMediaData {
    return {
      id: media.id,
      position: media.position,
      mediaKind: media.mediaKind,
      sourceUrl: media.sourceUrl,
      storedPath: media.storedPath,
      sha256: media.sha256,
      width: media.width,
      height: media.height,
      fetchStatus: media.fetchStatus,
    };
  }

  async getCommentsByPostIds(postIds: string[]): Promise<CommentData[]> {
    if (postIds.length === 0) return [];
    const comments = await this.commentRepo.find({
      postId: { $in: postIds },
    });
    return comments.map((c) => ({
      id: c.id,
      postId: c.postId,
      redditId: c.redditId,
      body: c.body,
      score: c.score,
      parentRedditId: c.parentRedditId,
      isOp: c.isOp,
      author: c.author,
      publishedAt: c.redditCreatedAt,
    }));
  }

  async getSubredditsByIds(ids: string[]): Promise<SubredditData[]> {
    if (ids.length === 0) return [];
    const subs = await this.subredditRepo.find({ id: { $in: ids } });
    return subs.map((s) => ({
      id: s.id,
      name: s.name,
      lastScrapedAt: s.lastScrapedAt,
      createdAt: s.createdAt,
    }));
  }

  async getSubredditByName(name: string): Promise<SubredditData | null> {
    const sub = await this.subredditRepo.findOne({ name });
    if (!sub) return null;
    return {
      id: sub.id,
      name: sub.name,
      lastScrapedAt: sub.lastScrapedAt,
      createdAt: sub.createdAt,
    };
  }

  async scrapeSubreddit(subredditName: string): Promise<void> {
    // Ensures the row exists before the job is queued: subscribers reference the
    // subreddit id immediately, and a duplicate enqueue is deduped anyway.
    await this.scraperService.ensureSubreddit(subredditName);
    await this.scrapeQueue.enqueue(subredditName);
  }

  async ensureCollected(ref: SourceRef): Promise<void> {
    if (ref.kind === 'rss') {
      await this.rssCollector.collectFeed(ref.id);
      return;
    }
    const subreddit = await this.subredditRepo.findOne({ id: ref.id });
    if (!subreddit) throw new BadRequestException('Source not found');
    await this.scrapeSubreddit(subreddit.name);
  }

  async listSources(): Promise<ContentSource[]> {
    const [subreddits, feeds] = await Promise.all([
      this.subredditRepo.findAll(),
      this.rssFeedRepo.findAll(),
    ]);
    const redditSources: ContentSource[] = subreddits.map((source) => ({
      kind: 'reddit',
      id: source.id,
      name: source.name,
      url: `https://www.reddit.com/r/${source.name}`,
      lastCollectedAt: source.lastScrapedAt,
      cooldownUntil: source.scrapeCooldownUntil,
      claimStartedAt: source.scrapeStartedAt,
      createdAt: source.createdAt,
    }));
    const rssSources: ContentSource[] = feeds.map((source) => ({
      kind: 'rss',
      id: source.id,
      name: source.name,
      url: source.url,
      lastCollectedAt: source.lastFetchedAt,
      cooldownUntil: source.fetchCooldownUntil,
      claimStartedAt: source.fetchStartedAt,
      createdAt: source.createdAt,
    }));
    return [...redditSources, ...rssSources].sort((left, right) => {
      if (left.kind !== right.kind) return left.kind.localeCompare(right.kind);
      return left.name.localeCompare(right.name);
    });
  }

  async validateSources(
    kind: ContentSlotKind,
    refs: SourceRef[],
  ): Promise<void> {
    const expected = expectedSourceKindForSlotKind(kind);
    for (const ref of refs) {
      if (ref.kind !== expected) {
        throw new BadRequestException(
          `A ${kind} slot requires ${expected} sources`,
        );
      }
      if (!ref.id || !ref.id.trim()) {
        throw new BadRequestException('Source reference requires an id');
      }
    }
    if (refs.length === 0) return;

    const ids = [...new Set(refs.map((ref) => ref.id))];
    const existingIds =
      expected === 'reddit'
        ? new Set(
            (await this.subredditRepo.find({ id: { $in: ids } })).map(
              (source) => source.id,
            ),
          )
        : new Set(
            (await this.rssFeedRepo.find({ id: { $in: ids } })).map(
              (source) => source.id,
            ),
          );
    const missing = ids.filter((id) => !existingIds.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Unknown ${expected} source ids: ${missing.join(', ')}`,
      );
    }
  }
}
