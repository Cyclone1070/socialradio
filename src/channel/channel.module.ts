import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import {
  ChannelSchema,
  ChannelVoiceRotationSchema,
  SegmentSchema,
  SlotSchema,
  SlotSourceSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { ChannelService } from './channel.service';
import {
  LineupService,
  LINEUP_RNG,
  DEFAULT_LINEUP_RNG,
} from './lineup.service';
import { ChannelOwnerGuard } from './channel-owner.guard';
import { PlaybackService } from './playback.service';
import { QueueService } from './queue.service';
import { SlotFillerService } from './slot-filler.service';
import { ChannelController } from './channel.controller';
import { AdminStoryController } from './admin-story.controller';
import { UserModule } from '../user/user.module';
import { PassportModule } from '@nestjs/passport';
import { MediaModule } from '../media/media.module';
import { ContentModule } from '../content/content.module';
import { StoryModule } from '../story/story.module';
import { ScriptModule } from '../script/script.module';
import { VoiceModule } from '../voice/voice.module';
import { StorageModule } from '../infrastructure/storage/storage.module';

@Module({
  imports: [
    MikroOrmModule.forFeature([
      ChannelSchema,
      SegmentSchema,
      ChannelVoiceRotationSchema,
      SlotSchema,
      SlotSourceSchema,
    ]),
    UserModule,
    PassportModule,
    MediaModule,
    ContentModule,
    StoryModule,
    ScriptModule,
    VoiceModule,
    StorageModule,
  ],
  controllers: [ChannelController, AdminStoryController],
  providers: [
    ChannelService,
    LineupService,
    ChannelOwnerGuard,
    PlaybackService,
    QueueService,
    SlotFillerService,
    { provide: LINEUP_RNG, useValue: DEFAULT_LINEUP_RNG },
  ],
  exports: [
    ChannelService,
    LineupService,
    PlaybackService,
    QueueService,
    SlotFillerService,
    MikroOrmModule,
  ],
})
export class ChannelModule {}
