import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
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
}
