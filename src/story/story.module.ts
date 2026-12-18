import { Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import {
  StoryItemSchema,
  StoryMatchSchema,
  StorySchema,
} from '../infrastructure/database/schemas/story.schema';
import { ConfigModule } from '@nestjs/config';
import { ContentModule } from '../content/content.module';
import { StorageModule } from '../infrastructure/storage/storage.module';
import { DecisionsModule } from '../infrastructure/decisions/decisions.module';
import { StoryContract } from './story.contract';
import { StoryService } from './story.service';
import { StoryMatchService } from './story-match.service';
import { StoryPrepService } from './story-prep.service';
import { StoryGateService } from './story-gate.service';
import {
  DEFAULT_STORY_PICK_RNG,
  STORY_PICK_RNG,
  StoryPickerService,
} from './story-picker.service';
import { StoryCleanupService } from './story-cleanup.service';

@Module({
  imports: [
    MikroOrmModule.forFeature([StorySchema, StoryItemSchema, StoryMatchSchema]),
    ContentModule,
    DecisionsModule,
    ConfigModule,
    StorageModule,
  ],
  providers: [
    StoryMatchService,
    StoryPrepService,
    StoryGateService,
    StoryPickerService,
    StoryCleanupService,
    StoryService,
    { provide: StoryContract, useClass: StoryService },
    { provide: STORY_PICK_RNG, useValue: DEFAULT_STORY_PICK_RNG },
  ],
  exports: [StoryContract, StoryService, StoryCleanupService],
})
export class StoryModule {}
