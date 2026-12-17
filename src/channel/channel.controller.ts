import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Req,
  Res,
  UseGuards,
  Header,
} from '@nestjs/common';
import * as express from 'express';
import { ChannelService } from './channel.service';
import { LineupService } from './lineup.service';
import { PlaybackService } from './playback.service';
import { InternalAuthGuard } from './internal-auth.guard';
import { ChannelOwnerGuard } from './channel-owner.guard';
import { ConfigureChannelDto } from './dto/configure-channel.dto';
import { SubscribeSubredditDto } from './dto/subscribe-subreddit.dto';
import { ChannelResponseDto } from './dto/channel-response.dto';
import { SaveLineupDto } from './dto/save-lineup.dto';
import { LineupResponseDto } from './dto/lineup-response.dto';
import { SubredditRef } from './entities/channel.entity';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';
import { JwtAuthGuard } from '../infrastructure/auth';

@Controller('channels')
export class ChannelController {
  constructor(
    private readonly channelService: ChannelService,
    private readonly lineupService: LineupService,
    private readonly playbackService: PlaybackService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard)
  async getUserChannels(
    @Req() req: express.Request & { user: { id: string } },
  ): Promise<ChannelResponseDto[]> {
    return await this.channelService.getUserChannels(req.user.id);
  }

  @Get('active')
  @UseGuards(InternalAuthGuard)
  async getActiveChannels(): Promise<ChannelResponseDto[]> {
    return await this.channelService.getAllChannels();
  }

  @Post()
  @UseGuards(JwtAuthGuard)
  async configureChannel(
    @Body() dto: ConfigureChannelDto,
    @Req() req: express.Request & { user: { id: string } },
  ): Promise<ChannelResponseDto> {
    return await this.channelService.configureChannel(dto, req.user.id);
  }

  @Post(':id/subreddits')
  @UseGuards(JwtAuthGuard, ChannelOwnerGuard)
  async subscribeToSubreddit(
    @Param('id') id: string,
    @Body() dto: SubscribeSubredditDto,
    @Req() req: express.Request & { user: { id: string; role?: string } },
  ): Promise<void> {
    await this.channelService.subscribeToSubreddit(
      id,
      dto.subredditName,
      req.user,
    );
  }

  @Get(':id/subreddits')
  @UseGuards(JwtAuthGuard)
  async getChannelSubreddits(@Param('id') id: string): Promise<SubredditRef[]> {
    return await this.channelService.getSubscribedSubreddits(id);
  }

  @Delete(':id/subreddits/:subName')
  @UseGuards(JwtAuthGuard, ChannelOwnerGuard)
  async unsubscribeFromSubreddit(
    @Param('id') id: string,
    @Param('subName') subName: string,
    @Req() req: express.Request & { user: { id: string; role?: string } },
  ): Promise<void> {
    await this.channelService.unsubscribeFromSubreddit(id, subName, req.user);
  }

  @Get(':id/lineup')
  @UseGuards(JwtAuthGuard, ChannelOwnerGuard)
  async getLineup(
    @Param('id') id: string,
    @Req() req: express.Request & { user: { id: string; role?: string } },
  ): Promise<LineupResponseDto> {
    return await this.lineupService.getLineup(id, req.user);
  }

  @Put(':id/lineup')
  @UseGuards(JwtAuthGuard, ChannelOwnerGuard)
  async saveLineup(
    @Param('id') id: string,
    @Body() dto: SaveLineupDto,
    @Req() req: express.Request & { user: { id: string; role?: string } },
  ): Promise<LineupResponseDto> {
    return await this.lineupService.replaceLineup(id, dto, req.user);
  }

  @Get(':id/live.m3u8')
  @UseGuards(OptionalJwtAuthGuard)
  @Header('Content-Type', 'application/vnd.apple.mpegurl')
  async getLiveManifest(
    @Param('id') id: string,
    @Req()
    req: express.Request & { user?: { id: string; role?: string } | null },
    @Res({ passthrough: true })
    res: express.Response,
  ): Promise<string> {
    const { manifest, visibility } = await this.playbackService.getLiveManifest(
      id,
      req?.user ?? null,
    );
    if (visibility === 'private') {
      res.setHeader('Cache-Control', 'private, no-store');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=2, s-maxage=2');
    }
    return manifest;
  }
}
