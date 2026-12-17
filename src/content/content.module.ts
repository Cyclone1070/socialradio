import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PassportModule } from '@nestjs/passport';
import {
  SubredditSchema,
  PostSchema,
  CommentSchema,
  RssFeedSchema,
} from '../infrastructure/database/schemas/content.schema';
import { RedditScraperService } from './reddit-scraper.service';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { ContentService } from './content.service';
import { RssFeedService } from './rss-feed.service';
import { ContentController } from './content.controller';
import { UserModule } from '../user/user.module';
import { ContentContract } from './content.contract';

@Module({
  imports: [
    MikroOrmModule.forFeature([
      SubredditSchema,
      PostSchema,
      CommentSchema,
      RssFeedSchema,
    ]),
    UserModule,
    PassportModule,
  ],
  controllers: [ContentController],
  providers: [
    RedditScraperService,
    ScraperService,
    ScrapeQueueService,
    ContentService,
    RssFeedService,
    {
      provide: ContentContract,
      useClass: ContentService,
    },
  ],
  exports: [
    ScraperService,
    RedditScraperService,
    ScrapeQueueService,
    ContentService,
    ContentContract,
    MikroOrmModule,
  ],
})
export class ContentModule {}
