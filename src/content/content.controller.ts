import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  BadRequestException,
  NotFoundException,
  UseGuards,
} from '@nestjs/common';
import { ScraperService } from './scraper.service';
import { ScrapeJobStatus, ScrapeQueueService } from './scrape-queue.service';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { Subreddit } from './entities/subreddit.entity';
import { Post as PostEntity } from './entities/post.entity';
import {
  SubredditSchema,
  PostSchema,
} from '../infrastructure/database/schemas/content.schema';
import { JwtAuthGuard, RolesGuard, Roles } from '../infrastructure/auth';
import { ScrapeSubredditDto } from './dto/scrape-subreddit.dto';
import { UpdateSubredditDto } from './dto/update-subreddit.dto';
import { CreateRssFeedDto } from './dto/create-rss-feed.dto';
import { CreateSubredditDto } from './dto/create-subreddit.dto';
import { UpdateRssFeedDto } from './dto/update-rss-feed.dto';
import {
  RssFeedResponseDto,
  toRssFeedResponse,
} from './dto/rss-feed-response.dto';
import { RssFeedService } from './rss-feed.service';
import {
  RssCollectorService,
  type RssCollectionResult,
} from './rss-collector.service';
import { ContentContract } from './content.contract';
import type { CommentSort } from './types/subreddit.types';

@Controller('admin/feeds')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ContentController {
  constructor(
    private readonly scraperService: ScraperService,
    private readonly scrapeQueue: ScrapeQueueService,
    @InjectRepository(SubredditSchema)
    private readonly subredditRepo: EntityRepository<Subreddit>,
    @InjectRepository(PostSchema)
    private readonly postRepo: EntityRepository<PostEntity>,
    private readonly rssFeedService: RssFeedService,
    private readonly rssCollectorService: RssCollectorService,
    private readonly contentContract: ContentContract,
  ) {}

  @Post('scrape')
  async scrape(@Body() dto: ScrapeSubredditDto): Promise<{ jobId: string }> {
    const normalizedName = dto.subredditName?.trim().toLowerCase();
    const job = await this.scrapeQueue.enqueue(normalizedName);
    return { jobId: job.id };
  }

  @Get('scrape/:jobId')
  async scrapeStatus(@Param('jobId') jobId: string): Promise<ScrapeJobStatus> {
    const job = await this.scrapeQueue.status(jobId);
    if (!job) throw new NotFoundException('scrape job not found');
    return job;
  }

  @Delete('cache')
  async cleanCache(): Promise<void> {
    await this.scraperService.cleanupOldData();
  }

  @Get('subreddits')
  async getSubreddits(): Promise<
    Array<{
      id: string;
      name: string;
      lastScrapedAt: Date | null;
      postCount: number;
      commentSort: CommentSort;
    }>
  > {
    const subreddits = await this.subredditRepo.findAll();
    const result = [];
    for (const sub of subreddits) {
      const count = await this.postRepo.count({
        subredditId: sub.id,
      });
      result.push({
        id: sub.id,
        name: sub.name,
        lastScrapedAt: sub.lastScrapedAt,
        postCount: count,
        commentSort: sub.commentSort,
      });
    }
    return result;
  }

  @Post('subreddits')
  async createSubreddit(
    @Body() dto: CreateSubredditDto,
  ): Promise<{ id: string; name: string; jobId: string }> {
    const name = dto.name?.trim().toLowerCase();
    if (!name) throw new BadRequestException('subreddit name is required');
    const valid = await this.scraperService.validateSubreddit(name);
    if (!valid) throw new BadRequestException('subreddit not found');
    const subreddit = await this.scraperService.ensureSubreddit(name);
    const job = await this.scrapeQueue.enqueue(subreddit.name);
    return { id: subreddit.id, name: subreddit.name, jobId: job.id };
  }

  @Delete('subreddits/:subredditName')
  async deleteSubreddit(
    @Param('subredditName') subredditName: string,
  ): Promise<void> {
    const normalizedName = subredditName?.trim().toLowerCase();
    if (!normalizedName) throw new NotFoundException('subreddit not found');
    const removed = await this.scraperService.deleteSubreddit(normalizedName);
    if (!removed) throw new NotFoundException('subreddit not found');
  }

  @Patch('subreddits/:subredditName')
  async updateSubreddit(
    @Param('subredditName') subredditName: string,
    @Body() dto: UpdateSubredditDto,
  ): Promise<{ id: string; name: string; commentSort: CommentSort }> {
    // The path name is normalized the same way stored names are; otherwise a
    // mixed-case source URL would look like an unknown source.
    const normalizedName = subredditName?.trim().toLowerCase();
    if (!normalizedName) throw new NotFoundException('subreddit not found');

    const updated = await this.scraperService.setSubredditCommentSort(
      normalizedName,
      dto.commentSort,
    );
    if (!updated) throw new NotFoundException('subreddit not found');

    return {
      id: updated.id,
      name: updated.name,
      commentSort: updated.commentSort,
    };
  }

  @Get('sources')
  async getSources() {
    return this.contentContract.listSources();
  }

  @Post('rss')
  async createRssFeed(
    @Body() dto: CreateRssFeedDto,
  ): Promise<RssFeedResponseDto> {
    const feed = await this.rssFeedService.create(dto);
    return toRssFeedResponse(feed);
  }

  @Patch('rss/:id')
  async updateRssFeed(
    @Param('id') id: string,
    @Body() dto: UpdateRssFeedDto,
  ): Promise<RssFeedResponseDto> {
    const feed = await this.rssFeedService.update(id, dto);
    return toRssFeedResponse(feed);
  }

  @Delete('rss/:id')
  async deleteRssFeed(@Param('id') id: string): Promise<void> {
    await this.rssFeedService.remove(id);
  }

  @Post('rss/:id/fetch')
  async fetchRssFeed(@Param('id') id: string): Promise<RssCollectionResult> {
    return this.rssCollectorService.collectFeed(id, { force: true });
  }
}
