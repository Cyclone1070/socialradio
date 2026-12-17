import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository } from '@mikro-orm/postgresql';
import { Roles, RolesGuard } from '../infrastructure/auth';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';
import {
  StoryContract,
  type StoryListFilters,
  type StoryListItem,
} from '../story/story.contract';
import {
  STORY_KINDS,
  STORY_STATUSES,
  type StoryKind,
  type StoryStatus,
} from '../story/types/story.types';
import { Channel } from './entities/channel.entity';

@Controller('admin/channels')
export class AdminStoryController {
  constructor(
    @InjectRepository(ChannelSchema)
    private readonly channelRepo: EntityRepository<Channel>,
    private readonly storyContract: StoryContract,
  ) {}

  @Get(':id/stories')
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles('admin')
  async getStories(
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('kind') kind?: string,
  ): Promise<StoryListItem[]> {
    const filters = this.parseFilters(status, kind);
    const channel = await this.channelRepo.findOne({ id });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    return await this.storyContract.listStories(id, filters);
  }

  @Post(':id/stories/prepare')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(AuthGuard('jwt'), RolesGuard)
  @Roles('admin')
  async prepareStories(@Param('id') id: string): Promise<void> {
    const channel = await this.channelRepo.findOne({ id });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    const now = new Date();
    channel.storyRetryAt = now;
    await this.channelRepo.nativeUpdate({ id }, { storyRetryAt: now });
  }

  private parseFilters(status: unknown, kind: unknown): StoryListFilters {
    const filters: StoryListFilters = {};
    if (status !== undefined) {
      if (
        typeof status !== 'string' ||
        !STORY_STATUSES.includes(status as StoryStatus)
      ) {
        throw new BadRequestException('Invalid story status');
      }
      filters.status = status as StoryStatus;
    }
    if (kind !== undefined) {
      if (
        typeof kind !== 'string' ||
        !STORY_KINDS.includes(kind as StoryKind)
      ) {
        throw new BadRequestException('Invalid story kind');
      }
      filters.kind = kind as StoryKind;
    }
    return filters;
  }
}
