import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import mikroOrmConfig from '../infrastructure/database/mikro-orm.config';
import { ChannelModule } from './channel.module';
import { ContentModule } from '../content/content.module';
import { StoryModule } from '../story/story.module';
import { PipelineWorkerService } from './pipeline-worker.service';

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
    ChannelModule,
    ContentModule,
    StoryModule,
  ],
  providers: [PipelineWorkerService],
})
export class PipelineWorkerModule {}
