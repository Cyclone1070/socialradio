import 'reflect-metadata';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@mikro-orm/nestjs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdminStoryController } from './admin-story.controller';
import { ChannelSchema } from '../infrastructure/database/schemas/channel.schema';
import { StoryContract, StoryListItem } from '../story/story.contract';
import { Channel } from './entities/channel.entity';
import { RolesGuard } from '../infrastructure/auth';
import { ROLES_KEY } from '../infrastructure/auth/roles.decorator';

describe('AdminStoryController', () => {
  let controller: AdminStoryController;

  const mockChannelRepo = {
    findOne: jest.fn(),
    nativeUpdate: jest.fn(),
  };

  const mockStoryContract = {
    listStories: jest.fn(),
  };

  const channel = new Channel(
    'Rock',
    'public',
    'owner-1',
    'chan-1',
    new Date('2026-01-01T00:00:00.000Z'),
  );

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminStoryController],
      providers: [
        {
          provide: getRepositoryToken(ChannelSchema),
          useValue: mockChannelRepo,
        },
        { provide: StoryContract, useValue: mockStoryContract },
      ],
    }).compile();

    controller = module.get<AdminStoryController>(AdminStoryController);
    jest.clearAllMocks();
  });

  describe('getStories', () => {
    it('returns story rows and passes parsed status and kind filters', async () => {
      mockChannelRepo.findOne.mockResolvedValue(channel);
      const rows = [
        {
          story: { id: 'story-1', status: 'approved', qualityScore: 80 },
          items: [],
        },
      ] as unknown as StoryListItem[];
      mockStoryContract.listStories.mockResolvedValue(rows);

      await expect(
        controller.getStories('chan-1', 'approved', 'call_in'),
      ).resolves.toBe(rows);
      expect(mockChannelRepo.findOne).toHaveBeenCalledWith({ id: 'chan-1' });
      expect(mockStoryContract.listStories).toHaveBeenCalledWith('chan-1', {
        status: 'approved',
        kind: 'call_in',
      });
    });

    it('omits filters that were not provided', async () => {
      mockChannelRepo.findOne.mockResolvedValue(channel);
      mockStoryContract.listStories.mockResolvedValue([]);

      await controller.getStories('chan-1');

      expect(mockStoryContract.listStories).toHaveBeenCalledWith('chan-1', {});
    });

    it('rejects an unknown status with 400 before querying stories', async () => {
      await expect(
        controller.getStories('chan-1', 'bogus', undefined),
      ).rejects.toThrow(BadRequestException);
      expect(mockStoryContract.listStories).not.toHaveBeenCalled();
    });

    it('rejects an unknown kind with 400 before querying stories', async () => {
      await expect(
        controller.getStories('chan-1', undefined, 'bogus'),
      ).rejects.toThrow(BadRequestException);
      expect(mockStoryContract.listStories).not.toHaveBeenCalled();
    });

    it('throws 404 when the channel does not exist', async () => {
      mockChannelRepo.findOne.mockResolvedValue(null);

      await expect(controller.getStories('missing')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockStoryContract.listStories).not.toHaveBeenCalled();
    });
  });

  describe('prepareStories', () => {
    it('sets the channel storyRetryAt to now and returns 202', async () => {
      mockChannelRepo.findOne.mockResolvedValue(channel);
      mockChannelRepo.nativeUpdate.mockResolvedValue(1);
      const before = Date.now();

      await controller.prepareStories('chan-1');

      const after = Date.now();
      expect(channel.storyRetryAt).toBeInstanceOf(Date);
      expect(channel.storyRetryAt?.getTime()).toBeGreaterThanOrEqual(before);
      expect(channel.storyRetryAt?.getTime()).toBeLessThanOrEqual(after);
      expect(mockChannelRepo.nativeUpdate).toHaveBeenCalledWith(
        { id: 'chan-1' },
        { storyRetryAt: channel.storyRetryAt },
      );
      expect(
        Reflect.getMetadata(
          '__httpCode__',
          // eslint-disable-next-line @typescript-eslint/unbound-method
          AdminStoryController.prototype.prepareStories,
        ),
      ).toBe(202);
    });

    it('throws 404 when the channel does not exist', async () => {
      mockChannelRepo.findOne.mockResolvedValue(null);

      await expect(controller.prepareStories('missing')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockChannelRepo.nativeUpdate).not.toHaveBeenCalled();
    });
  });

  describe('route guards and legacy topic removal', () => {
    it('guards both handlers with JWT auth and the admin role', () => {
      const handlers = [
        // eslint-disable-next-line @typescript-eslint/unbound-method
        AdminStoryController.prototype.getStories,
        // eslint-disable-next-line @typescript-eslint/unbound-method
        AdminStoryController.prototype.prepareStories,
      ];

      for (const handler of handlers) {
        const guards = Reflect.getMetadata('__guards__', handler) as unknown[];
        expect(guards).toHaveLength(2);
        expect(guards[1]).toBe(RolesGuard);
        expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['admin']);
      }
    });

    it('has no legacy topic handler', () => {
      expect(
        (controller as unknown as Record<string, unknown>).getTopics,
      ).toBeUndefined();
    });
  });
});
