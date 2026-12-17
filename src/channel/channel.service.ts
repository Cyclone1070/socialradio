import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@mikro-orm/nestjs';
import { EntityRepository, EntityManager } from '@mikro-orm/postgresql';
import { Channel } from './entities/channel.entity';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';
import { ConfigureChannelDto } from './dto/configure-channel.dto';
import { ChannelResponseDto } from './dto/channel-response.dto';

export interface ChannelActor {
  id: string;
  role?: string;
}

export function assertChannelOwner(
  ownerId: string | null,
  actor: ChannelActor,
): void {
  if (!actor || !actor.id) {
    throw new UnauthorizedException('Unauthorized');
  }
  if (ownerId !== actor.id && actor.role !== 'admin') {
    throw new ForbiddenException('Forbidden');
  }
}

@Injectable()
export class ChannelService {
  constructor(
    @InjectRepository(ChannelSchema)
    private readonly channelRepo: EntityRepository<Channel>,
    private readonly em: EntityManager,
  ) {}

  async configureChannel(
    dto: ConfigureChannelDto,
    ownerId: string,
  ): Promise<ChannelResponseDto> {
    const channel = new Channel();
    channel.name = dto.name;
    channel.visibility = dto.visibility || 'private';
    channel.ownerId = ownerId;

    await this.em.persist(channel).flush();

    return {
      id: channel.id,
      name: channel.name,
      visibility: channel.visibility,
      ownerId: channel.ownerId,
      createdAt: channel.createdAt,
    };
  }

  async assertChannelAccess(
    channelId: string,
    actor: ChannelActor,
  ): Promise<Channel> {
    const channel = await this.channelRepo.findOne({ id: channelId });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    assertChannelOwner(channel.ownerId, actor);
    return channel;
  }

  async getUserChannels(ownerId: string): Promise<ChannelResponseDto[]> {
    const channels = await this.channelRepo.find({ ownerId });
    return channels.map((c) => ({
      id: c.id,
      name: c.name,
      visibility: c.visibility,
      ownerId: c.ownerId,
      createdAt: c.createdAt,
    }));
  }

  async getAllChannels(): Promise<ChannelResponseDto[]> {
    const channels = await this.channelRepo.findAll();
    return channels.map((c) => ({
      id: c.id,
      name: c.name,
      visibility: c.visibility,
      ownerId: c.ownerId,
      createdAt: c.createdAt,
    }));
  }

  async getChannel(id: string): Promise<ChannelResponseDto> {
    const channel = await this.channelRepo.findOne({ id });
    if (!channel) {
      throw new NotFoundException('Channel not found');
    }
    return {
      id: channel.id,
      name: channel.name,
      visibility: channel.visibility,
      ownerId: channel.ownerId,
      createdAt: channel.createdAt,
    };
  }
}
