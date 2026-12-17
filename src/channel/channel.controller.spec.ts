import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  NotFoundException,
  UnauthorizedException,
  ValidationPipe,
} from '@nestjs/common';
import request from 'supertest';
import { ChannelController } from './channel.controller';
import { ChannelService } from './channel.service';
import { PlaybackService } from './playback.service';
import { LineupService } from './lineup.service';
import { InternalAuthGuard } from './internal-auth.guard';
import { ChannelOwnerGuard } from './channel-owner.guard';
import { ConfigureChannelDto } from './dto/configure-channel.dto';
import { SubscribeSubredditDto } from './dto/subscribe-subreddit.dto';
import { JwtAuthGuard } from '../infrastructure/auth';
import { Request, Response } from 'express';

describe('ChannelController', () => {
  let controller: ChannelController;

  const mockChannelService = {
    getUserChannels: jest.fn(),
    getAllChannels: jest.fn(),
    configureChannel: jest.fn(),
    subscribeToSubreddit: jest.fn(),
    unsubscribeFromSubreddit: jest.fn(),
    getSubscribedSubreddits: jest.fn(),
    assertChannelAccess: jest.fn(),
  };

  const mockPlaybackService = {
    getLiveManifest: jest.fn(),
  };

  const mockLineupService = {
    getLineup: jest.fn(),
    replaceLineup: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ChannelController],
      providers: [
        { provide: ChannelService, useValue: mockChannelService },
        { provide: PlaybackService, useValue: mockPlaybackService },
        { provide: LineupService, useValue: mockLineupService },
      ],
    })
      .overrideGuard(InternalAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<ChannelController>(ChannelController);
    jest.clearAllMocks();
  });

  describe('getUserChannels', () => {
    it('should return user channels', async () => {
      const channels = [
        { id: '1', name: 'Public', visibility: 'public', ownerId: null },
      ];
      mockChannelService.getUserChannels.mockResolvedValue(channels);

      const req = {
        user: { id: 'user-1' },
      } as Request & { user: { id: string } };
      const result = await controller.getUserChannels(req);

      expect(mockChannelService.getUserChannels).toHaveBeenCalledWith('user-1');
      expect(result).toEqual(channels);
    });
  });

  describe('getActiveChannels', () => {
    it('should return all channels for streaming discovery', async () => {
      const channels = [
        { id: '1', name: 'Channel 1', visibility: 'public', ownerId: null },
      ];
      mockChannelService.getAllChannels.mockResolvedValue(channels);

      const result = await controller.getActiveChannels();

      expect(mockChannelService.getAllChannels).toHaveBeenCalled();
      expect(result).toEqual(channels);
    });
  });

  describe('configureChannel', () => {
    it('should configure channel and return response', async () => {
      const dto: ConfigureChannelDto = {
        name: 'My Radio',
        visibility: 'private',
      };
      const channel = {
        id: 'chan-1',
        name: 'My Radio',
        visibility: 'private',
        ownerId: 'user-1',
      };
      mockChannelService.configureChannel.mockResolvedValue(channel);

      const req = {
        user: { id: 'user-1' },
      } as Request & { user: { id: string } };
      const result = await controller.configureChannel(dto, req);

      expect(mockChannelService.configureChannel).toHaveBeenCalledWith(
        dto,
        'user-1',
      );
      expect(result).toEqual(channel);
    });
  });

  describe('subscribeToSubreddit', () => {
    it('should subscribe subreddit to channel as the authenticated user', async () => {
      mockChannelService.subscribeToSubreddit.mockResolvedValue(undefined);
      const req = {
        user: { id: 'user-1', role: 'user' },
      } as Request & { user: { id: string; role?: string } };

      await controller.subscribeToSubreddit(
        'chan-1',
        { subredditName: 'AskReddit' },
        req,
      );

      expect(mockChannelService.subscribeToSubreddit).toHaveBeenCalledWith(
        'chan-1',
        'AskReddit',
        req.user,
      );
    });
  });

  describe('unsubscribeFromSubreddit', () => {
    it('should unsubscribe subreddit from channel as the authenticated user', async () => {
      mockChannelService.unsubscribeFromSubreddit.mockResolvedValue(undefined);
      const req = {
        user: { id: 'user-1', role: 'user' },
      } as Request & { user: { id: string; role?: string } };

      await controller.unsubscribeFromSubreddit('chan-1', 'AskReddit', req);

      expect(mockChannelService.unsubscribeFromSubreddit).toHaveBeenCalledWith(
        'chan-1',
        'AskReddit',
        req.user,
      );
    });
  });

  describe('getChannelSubreddits', () => {
    it('should return the channel subreddits from the service', async () => {
      const subreddits = [{ id: 'sub-1', name: 'askreddit' }];
      mockChannelService.getSubscribedSubreddits.mockResolvedValue(subreddits);

      const result = await controller.getChannelSubreddits('chan-1');

      expect(mockChannelService.getSubscribedSubreddits).toHaveBeenCalledWith(
        'chan-1',
      );
      expect(result).toEqual(subreddits);
    });
  });

  describe('line-up routes', () => {
    const lineup = {
      channelId: 'chan-1',
      slots: [],
      loopOrder: null,
      nextSlotPosition: 1,
    };

    it('delegates GET lineup to the service with the requesting user', async () => {
      mockLineupService.getLineup.mockResolvedValue(lineup);
      const req = {
        user: { id: 'owner-1', role: 'user' },
      } as Request & { user: { id: string; role?: string } };

      await expect(controller.getLineup('chan-1', req)).resolves.toEqual(
        lineup,
      );
      expect(mockLineupService.getLineup).toHaveBeenCalledWith(
        'chan-1',
        req.user,
      );
    });

    it('delegates PUT lineup to the service with the DTO and requesting user', async () => {
      mockLineupService.replaceLineup.mockResolvedValue(lineup);
      const dto = { slots: [] };
      const req = {
        user: { id: 'owner-1', role: 'user' },
      } as Request & { user: { id: string; role?: string } };

      await expect(controller.saveLineup('chan-1', dto, req)).resolves.toEqual(
        lineup,
      );
      expect(mockLineupService.replaceLineup).toHaveBeenCalledWith(
        'chan-1',
        dto,
        req.user,
      );
    });
  });

  describe('getLiveManifest', () => {
    describe('Cycle 4.1: Controller Route Binding', () => {
      it('delegates to playbackService.getLiveManifest and sets public Cache-Control', async () => {
        const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n';
        mockPlaybackService.getLiveManifest.mockResolvedValue({
          manifest,
          visibility: 'public',
        });

        const req = { user: null } as unknown as Request & {
          user?: { id: string; role?: string } | null;
        };
        const setHeader = jest.fn();
        const res = { setHeader } as unknown as Response;
        const result = await controller.getLiveManifest('chan-1', req, res);

        expect(mockPlaybackService.getLiveManifest).toHaveBeenCalledWith(
          'chan-1',
          null,
        );
        expect(setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          'public, max-age=2, s-maxage=2',
        );
        expect(result).toBe(manifest);
      });

      it('sets private, no-store Cache-Control for private channels (Security Invariant)', async () => {
        const manifest = '#EXTM3U\n#EXT-X-VERSION:3\n';
        mockPlaybackService.getLiveManifest.mockResolvedValue({
          manifest,
          visibility: 'private',
        });

        const req = { user: { id: 'user-1' } } as unknown as Request & {
          user?: { id: string; role?: string } | null;
        };
        const setHeader = jest.fn();
        const res = { setHeader } as unknown as Response;
        const result = await controller.getLiveManifest('chan-priv', req, res);

        expect(setHeader).toHaveBeenCalledWith(
          'Cache-Control',
          'private, no-store',
        );
        expect(result).toBe(manifest);
      });
    });

    describe('Cycle 4.2: HLS Response Headers (Invariant HLS-6)', () => {
      interface HeaderMeta {
        name: string;
        value: string;
      }

      it('sets Content-Type to application/vnd.apple.mpegurl', () => {
        // eslint-disable-next-line @typescript-eslint/unbound-method
        const targetMethod = ChannelController.prototype.getLiveManifest;
        const headers = Reflect.getMetadata('__headers__', targetMethod) as
          HeaderMeta[] | undefined;

        const contentTypeHeader = headers?.find(
          (h) => h.name === 'Content-Type',
        );
        expect(contentTypeHeader?.value).toBe('application/vnd.apple.mpegurl');
      });
    });
  });

  describe('SubscribeSubredditDto validation', () => {
    it('rejects a non-string subredditName via the validation pipe', async () => {
      const pipe = new ValidationPipe();
      await expect(
        pipe.transform(
          { subredditName: 123 },
          { type: 'body', metatype: SubscribeSubredditDto },
        ),
      ).rejects.toThrow();
    });

    it('rejects an empty subredditName via the validation pipe', async () => {
      const pipe = new ValidationPipe();
      await expect(
        pipe.transform(
          { subredditName: '' },
          { type: 'body', metatype: SubscribeSubredditDto },
        ),
      ).rejects.toThrow();
    });
  });

  describe('HTTP auth and route wiring', () => {
    let app: INestApplication;

    const authenticatedJwtGuard = {
      canActivate: (context: ExecutionContext): boolean => {
        const req = context.switchToHttp().getRequest<{
          headers: Record<string, string | undefined>;
          user?: { id: string; role?: string };
        }>();
        if (!req.headers.authorization) {
          throw new UnauthorizedException('Unauthorized');
        }
        req.user = {
          id: req.headers['x-test-user'] ?? 'owner-1',
          role: req.headers['x-test-role'] ?? 'user',
        };
        return true;
      },
    };

    beforeEach(async () => {
      mockChannelService.assertChannelAccess.mockImplementation(
        (channelId: string, user: { id: string; role?: string }) => {
          if (channelId === 'missing') {
            throw new NotFoundException('Channel not found');
          }
          if (user.id !== 'owner-1' && user.role !== 'admin') {
            throw new ForbiddenException('Forbidden');
          }
          return { id: channelId };
        },
      );
      mockLineupService.getLineup.mockResolvedValue({
        channelId: 'chan-1',
        slots: [],
        loopOrder: null,
        nextSlotPosition: 1,
      });
      mockLineupService.replaceLineup.mockResolvedValue({
        channelId: 'chan-1',
        slots: [],
        loopOrder: null,
        nextSlotPosition: 1,
      });
      mockChannelService.subscribeToSubreddit.mockResolvedValue(undefined);
      mockChannelService.unsubscribeFromSubreddit.mockResolvedValue(undefined);
      mockChannelService.getSubscribedSubreddits.mockResolvedValue([]);

      const module: TestingModule = await Test.createTestingModule({
        controllers: [ChannelController],
        providers: [
          { provide: ChannelService, useValue: mockChannelService },
          { provide: PlaybackService, useValue: mockPlaybackService },
          { provide: LineupService, useValue: mockLineupService },
          ChannelOwnerGuard,
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue(authenticatedJwtGuard)
        .overrideGuard(InternalAuthGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = module.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({ transform: true, whitelist: true }),
      );
      await app.init();
    });

    afterEach(async () => {
      await app?.close();
    });

    const ownerAuth = {
      authorization: 'Bearer test',
      'x-test-user': 'owner-1',
      'x-test-role': 'user',
    };
    const intruderAuth = {
      authorization: 'Bearer test',
      'x-test-user': 'intruder',
      'x-test-role': 'user',
    };

    it('GET /channels/:id/lineup requires JWT and owner-or-admin', async () => {
      await request(app.getHttpServer())
        .get('/channels/chan-1/lineup')
        .expect(401);
      await request(app.getHttpServer())
        .get('/channels/chan-1/lineup')
        .set(intruderAuth)
        .expect(403);

      await request(app.getHttpServer())
        .get('/channels/chan-1/lineup')
        .set(ownerAuth)
        .expect(200);
      expect(mockLineupService.getLineup).toHaveBeenLastCalledWith('chan-1', {
        id: 'owner-1',
        role: 'user',
      });

      await request(app.getHttpServer())
        .get('/channels/chan-1/lineup')
        .set({
          authorization: 'Bearer test',
          'x-test-user': 'admin-1',
          'x-test-role': 'admin',
        })
        .expect(200);
    });

    it('PUT /channels/:id/lineup validates the body and requires owner-or-admin', async () => {
      const body = {
        slots: [
          {
            kind: 'call_in',
            durationSeconds: 900,
            sources: [{ kind: 'reddit', id: 'sub-1' }],
          },
        ],
      };

      await request(app.getHttpServer())
        .put('/channels/chan-1/lineup')
        .send(body)
        .expect(401);
      await request(app.getHttpServer())
        .put('/channels/chan-1/lineup')
        .set(intruderAuth)
        .send(body)
        .expect(403);
      expect(mockLineupService.replaceLineup).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .put('/channels/chan-1/lineup')
        .set(ownerAuth)
        .send(body)
        .expect(200);
      expect(mockLineupService.replaceLineup).toHaveBeenCalledWith(
        'chan-1',
        expect.objectContaining({
          slots: [
            expect.objectContaining({
              kind: 'call_in',
              durationSeconds: 900,
              sources: [{ kind: 'reddit', id: 'sub-1' }],
            }),
          ],
        }),
        { id: 'owner-1', role: 'user' },
      );

      mockLineupService.replaceLineup.mockClear();
      await request(app.getHttpServer())
        .put('/channels/chan-1/lineup')
        .set(ownerAuth)
        .send({
          slots: [{ kind: 'call_in', durationSeconds: 900, sources: [] }],
        })
        .expect(400);
      expect(mockLineupService.replaceLineup).not.toHaveBeenCalled();
    });

    it('requires owner-or-admin for legacy subscription writes but only JWT for the read route', async () => {
      await request(app.getHttpServer())
        .get('/channels/chan-1/subreddits')
        .expect(401);
      await request(app.getHttpServer())
        .get('/channels/chan-1/subreddits')
        .set(intruderAuth)
        .expect(200);
      expect(mockChannelService.getSubscribedSubreddits).toHaveBeenCalledWith(
        'chan-1',
      );

      await request(app.getHttpServer())
        .post('/channels/chan-1/subreddits')
        .set(intruderAuth)
        .send({ subredditName: 'AskReddit' })
        .expect(403);
      expect(mockChannelService.subscribeToSubreddit).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .post('/channels/chan-1/subreddits')
        .set(ownerAuth)
        .send({ subredditName: 'AskReddit' })
        .expect(201);
      expect(mockChannelService.subscribeToSubreddit).toHaveBeenCalledWith(
        'chan-1',
        'askreddit',
        { id: 'owner-1', role: 'user' },
      );

      await request(app.getHttpServer())
        .delete('/channels/chan-1/subreddits/askreddit')
        .set(intruderAuth)
        .expect(403);
      expect(
        mockChannelService.unsubscribeFromSubreddit,
      ).not.toHaveBeenCalled();

      await request(app.getHttpServer())
        .delete('/channels/chan-1/subreddits/askreddit')
        .set(ownerAuth)
        .expect(200);
      expect(mockChannelService.unsubscribeFromSubreddit).toHaveBeenCalledWith(
        'chan-1',
        'askreddit',
        { id: 'owner-1', role: 'user' },
      );
    });
  });
});
