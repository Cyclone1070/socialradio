import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import mikroOrmConfig from '../infrastructure/database/mikro-orm.config';
import {
  SubredditSchema,
  PostSchema,
  CommentSchema,
} from '../infrastructure/database/schemas/content.schema';
import { RedditScraperService } from './reddit-scraper.service';
import { RedditMaterialService } from './reddit-material.service';
import { PostMediaCaptureService } from './post-media-capture.service';
import { LinkSnapshotService } from './link-snapshot.service';
import { SafeHttpClient } from './safe-http.client';
import { StorageModule } from '../infrastructure/storage/storage.module';
import { ScraperService } from './scraper.service';
import { ScrapeQueueService } from './scrape-queue.service';
import { ScrapeWorkerService } from './scrape-worker.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MikroOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const databaseUrl = config.get<string>('DATABASE_URL');
        return {
          ...mikroOrmConfig,
          driver: PostgreSqlDriver,
          clientUrl: databaseUrl || mikroOrmConfig.clientUrl,
        };
      },
      inject: [ConfigService],
    }),
    MikroOrmModule.forFeature([SubredditSchema, PostSchema, CommentSchema]),
    StorageModule,
  ],
  providers: [
    RedditScraperService,
    {
      provide: SafeHttpClient,
      useFactory: () => new SafeHttpClient(),
    },
    PostMediaCaptureService,
    LinkSnapshotService,
    RedditMaterialService,
    ScraperService,
    ScrapeQueueService,
    ScrapeWorkerService,
  ],
})
export class ScrapeWorkerModule {}
