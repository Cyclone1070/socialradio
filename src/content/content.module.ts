import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule } from '@nestjs/config';
import {
  SubredditSchema,
  PostSchema,
  CommentSchema,
  RssFeedSchema,
  ArticleSourceSchema,
  ArticleSchema,
} from '../infrastructure/database/schemas/content.schema';
import { RedditScraperService } from './reddit-scraper.service';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { ContentService } from './content.service';
import { RssFeedService } from './rss-feed.service';
import { RssCollectorService } from './rss-collector.service';
import { SafeHttpClient } from './safe-http.client';
import { ContentController } from './content.controller';
import { UserModule } from '../user/user.module';
import { ContentContract } from './content.contract';
import { StorageModule } from '../infrastructure/storage/storage.module';
import { PostMediaCaptureService } from './post-media-capture.service';
import { LinkSnapshotService } from './link-snapshot.service';
import { RedditMaterialService } from './reddit-material.service';

@Module({
  imports: [
    MikroOrmModule.forFeature([
      SubredditSchema,
      PostSchema,
      CommentSchema,
      RssFeedSchema,
      ArticleSourceSchema,
      ArticleSchema,
    ]),
    ConfigModule,
    UserModule,
    PassportModule,
    StorageModule,
  ],
  controllers: [ContentController],
  providers: [
    RedditScraperService,
    ScraperService,
    ScrapeQueueService,
    ContentService,
    RssFeedService,
    {
      provide: SafeHttpClient,
      useFactory: () => new SafeHttpClient(),
    },
    PostMediaCaptureService,
    LinkSnapshotService,
    RedditMaterialService,
    RssCollectorService,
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
