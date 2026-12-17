import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ChannelOwnerGuard } from './channel-owner.guard';
import { ChannelService } from './channel.service';

function httpContext(request: unknown): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('ChannelOwnerGuard', () => {
  const channelService = {
    assertChannelAccess: jest.fn(),
  };
  let guard: ChannelOwnerGuard;

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new ChannelOwnerGuard(channelService as unknown as ChannelService);
  });

  it('delegates the channel id and user to the service owner check', async () => {
    channelService.assertChannelAccess.mockResolvedValue(undefined);
    const request = {
      user: { id: 'user-1', role: 'user' },
      params: { id: 'chan-1' },
    };

    await expect(guard.canActivate(httpContext(request))).resolves.toBe(true);
    expect(channelService.assertChannelAccess).toHaveBeenCalledWith(
      'chan-1',
      request.user,
    );
  });

  it('rejects an unauthenticated request with 401', async () => {
    const request = { params: { id: 'chan-1' } };
    await expect(guard.canActivate(httpContext(request))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(channelService.assertChannelAccess).not.toHaveBeenCalled();
  });

  it('propagates a 403 from the service owner check', async () => {
    channelService.assertChannelAccess.mockRejectedValue(
      new ForbiddenException('Forbidden'),
    );
    const request = {
      user: { id: 'other', role: 'user' },
      params: { id: 'chan-1' },
    };

    await expect(guard.canActivate(httpContext(request))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('propagates a 404 for a missing channel', async () => {
    channelService.assertChannelAccess.mockRejectedValue(
      new NotFoundException('Channel not found'),
    );
    const request = {
      user: { id: 'user-1', role: 'user' },
      params: { id: 'missing' },
    };

    await expect(guard.canActivate(httpContext(request))).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects a route without a channel id param', async () => {
    const request = { user: { id: 'user-1' }, params: {} };
    await expect(guard.canActivate(httpContext(request))).rejects.toThrow(
      ForbiddenException,
    );
  });
});
