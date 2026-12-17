import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { EntityManager } from '@mikro-orm/postgresql';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ChannelService } from './channel.service';
import { Channel } from './entities/channel.entity';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';

describe('ChannelService', () => {
  let service: ChannelService;
  const owner = { id: 'owner-1', role: 'user' };
  const admin = { id: 'admin-1', role: 'admin' };

  const mockChannelRepo = {
    find: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
  };

  const mockEntityManager = {
    persist: jest.fn().mockReturnThis(),
    flush: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChannelService,
        {
          provide: getRepositoryToken(ChannelSchema),
          useValue: mockChannelRepo,
        },
        { provide: EntityManager, useValue: mockEntityManager },
      ],
    }).compile();

    service = module.get<ChannelService>(ChannelService);
    jest.clearAllMocks();
    mockEntityManager.persist.mockReturnThis();
  });

  describe('configureChannel', () => {
    it('should create and return a private channel', async () => {
      const dto = { name: 'My Radio', visibility: 'private' as const };
      const ownerId = 'user-1';

      mockEntityManager.persist.mockImplementation((chan: Channel) => {
        Object.assign(chan, { id: 'chan-1' });
        return mockEntityManager;
      });

      const result = await service.configureChannel(dto, ownerId);

      expect(mockEntityManager.persist).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'My Radio',
          visibility: 'private',
          ownerId,
        }),
      );
      expect(mockEntityManager.flush).toHaveBeenCalled();
      expect(result.id).toBe('chan-1');
      expect(result.name).toBe('My Radio');
      expect(result.visibility).toBe('private');
    });
  });

  describe('legacy subscription methods', () => {
    it('are removed from the service', () => {
      const legacy = service as unknown as Record<string, unknown>;

      expect(legacy.subscribeToSubreddit).toBeUndefined();
      expect(legacy.unsubscribeFromSubreddit).toBeUndefined();
      expect(legacy.getSubscribedSubreddits).toBeUndefined();
    });
  });

  describe('assertChannelAccess', () => {
    it('allows the channel owner and returns the channel', async () => {
      const channel = Object.assign(new Channel(), {
        id: 'chan-1',
        ownerId: 'owner-1',
      });
      mockChannelRepo.findOne.mockResolvedValue(channel);

      await expect(service.assertChannelAccess('chan-1', owner)).resolves.toBe(
        channel,
      );
      expect(mockChannelRepo.findOne).toHaveBeenCalledWith({ id: 'chan-1' });
    });

    it('allows an admin and rejects another user with 403', async () => {
      const channel = Object.assign(new Channel(), {
        id: 'chan-1',
        ownerId: 'owner-1',
      });
      mockChannelRepo.findOne.mockResolvedValue(channel);

      await expect(service.assertChannelAccess('chan-1', admin)).resolves.toBe(
        channel,
      );
      await expect(
        service.assertChannelAccess('chan-1', { id: 'intruder' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFound when the channel does not exist', async () => {
      mockChannelRepo.findOne.mockResolvedValue(null);
      await expect(
        service.assertChannelAccess('missing', owner),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
