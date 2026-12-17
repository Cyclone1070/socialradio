import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ChannelService } from './channel.service';

interface ChannelRequest {
  user?: { id: string; role?: string };
  params?: { id?: string };
}

@Injectable()
export class ChannelOwnerGuard implements CanActivate {
  constructor(private readonly channelService: ChannelService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ChannelRequest>();
    const user = request.user;
    if (!user) {
      throw new UnauthorizedException('Unauthorized');
    }
    const channelId = request.params?.id;
    if (!channelId) {
      throw new ForbiddenException('Forbidden');
    }
    await this.channelService.assertChannelAccess(channelId, user);
    return true;
  }
}
