import { Channel } from './channel.entity';

describe('ChannelEntity', () => {
  describe('In-Memory OOP Invariants & Encapsulation', () => {
    it('sets and trims channel name correctly', () => {
      const channel = new Channel('  Indie Rock FM  ');
      expect(channel.name).toBe('Indie Rock FM');
    });

    it('throws error when setting empty or whitespace name', () => {
      expect(() => new Channel('')).toThrow('Channel name cannot be empty');
      expect(() => new Channel('   ')).toThrow('Channel name cannot be empty');

      const channel = new Channel('Valid');
      expect(() => {
        channel.name = '  ';
      }).toThrow('Channel name cannot be empty');
    });

    it('validates visibility values (public | private)', () => {
      const channel = new Channel('Rock', 'private');
      expect(channel.visibility).toBe('private');

      channel.visibility = 'public';
      expect(channel.visibility).toBe('public');

      expect(() => {
        // @ts-expect-error test runtime invalid value
        channel.visibility = 'secret';
      }).toThrow('Invalid visibility');
    });

    it('has no legacy subscription or completed-post collections', () => {
      const channel = new Channel('Rock');

      expect('subreddits' in channel).toBe(false);
      expect('completedPosts' in channel).toBe(false);
      expect(
        (channel as unknown as Record<string, unknown>).subreddits,
      ).toBeUndefined();
      expect(
        (channel as unknown as Record<string, unknown>).completedPosts,
      ).toBeUndefined();
    });

    it('enforces currentPlayOrder >= 1 or null', () => {
      const channel = new Channel('Rock');
      expect(channel.currentPlayOrder).toBeNull();

      channel.currentPlayOrder = 5;
      expect(channel.currentPlayOrder).toBe(5);

      channel.currentPlayOrder = null;
      expect(channel.currentPlayOrder).toBeNull();

      expect(() => {
        channel.currentPlayOrder = 0;
      }).toThrow('currentPlayOrder must be an integer >= 1');

      expect(() => {
        channel.currentPlayOrder = -3;
      }).toThrow('currentPlayOrder must be an integer >= 1');

      expect(() => {
        channel.currentPlayOrder = 1.5;
      }).toThrow('currentPlayOrder must be an integer >= 1');
    });

    it('manages id, ownerId, currentSegmentId encapsulation', () => {
      const channel = new Channel('Jazz Radio', 'public', 'user-1', 'chan-123');
      expect(channel.ownerId).toBe('user-1');
      expect(channel.id).toBe('chan-123');

      channel.ownerId = 'user-2';
      expect(channel.ownerId).toBe('user-2');
      channel.ownerId = null;
      expect(channel.ownerId).toBeNull();

      expect(channel.currentSegmentId).toBeNull();
      channel.currentSegmentId = 'seg-abc';
      expect(channel.currentSegmentId).toBe('seg-abc');
      channel.currentSegmentId = null;
      expect(channel.currentSegmentId).toBeNull();
    });

    it('validates ownerId and currentSegmentId to prevent empty/whitespace strings', () => {
      const channel = new Channel('Rock Radio');
      expect(() => {
        channel.ownerId = '   ';
      }).toThrow('ownerId cannot be empty');

      expect(() => {
        channel.currentSegmentId = '   ';
      }).toThrow('currentSegmentId cannot be empty');
    });

    it('enforces read-only createdAt managed by DB without Node clock generation', () => {
      const unpersistedChannel = new Channel('Fresh FM');
      expect(unpersistedChannel.createdAt).toBeUndefined();

      const persistedDate = new Date('2026-01-01T00:00:00.000Z');
      const persistedChannel = new Channel(
        'Archived FM',
        'public',
        null,
        'chan-archived',
        persistedDate,
      );
      expect(persistedChannel.createdAt).toEqual(persistedDate);
      expect(persistedChannel.id).toBe('chan-archived');
    });
  });

  describe('Cycle 2.1: Virtual Clock Properties', () => {
    it('initializes playheadStartedAt and lastActiveAt as null by default', () => {
      const channel = new Channel();
      expect(channel.playheadStartedAt).toBeNull();
      expect(channel.lastActiveAt).toBeNull();
    });

    it('allows assigning Date values to playheadStartedAt and lastActiveAt', () => {
      const channel = new Channel();
      const now = new Date();
      channel.playheadStartedAt = now;
      channel.lastActiveAt = now;

      expect(channel.playheadStartedAt).toEqual(now);
      expect(channel.lastActiveAt).toEqual(now);
    });

    it('returns defensive copies of Date getters to prevent mutation leaks', () => {
      const persistedDate = new Date('2026-01-01T00:00:00.000Z');
      const channel = new Channel(
        'Rock',
        'public',
        null,
        'chan-1',
        persistedDate,
      );
      const now = new Date('2026-06-01T12:00:00.000Z');
      channel.playheadStartedAt = now;
      channel.lastActiveAt = now;

      const leakedCreated = channel.createdAt;
      leakedCreated?.setTime(0);
      expect(channel.createdAt?.toISOString()).toBe('2026-01-01T00:00:00.000Z');

      const leakedPlayhead = channel.playheadStartedAt;
      leakedPlayhead?.setTime(0);
      expect(channel.playheadStartedAt?.toISOString()).toBe(
        '2026-06-01T12:00:00.000Z',
      );

      const leakedActive = channel.lastActiveAt;
      leakedActive?.setTime(0);
      expect(channel.lastActiveAt?.toISOString()).toBe(
        '2026-06-01T12:00:00.000Z',
      );
    });

    describe('line-up, story prep and reporter state', () => {
      it('defaults nextSlotPosition to 1 and loopOrder to null', () => {
        const channel = new Channel('Rock');
        expect(channel.nextSlotPosition).toBe(1);
        expect(channel.loopOrder).toBeNull();
        expect(channel.storyClaimId).toBeNull();
        expect(channel.storyClaimedAt).toBeNull();
        expect(channel.storyRetryAt).toBeNull();
        expect(channel.reporterVoiceId).toBeNull();
      });

      it('validates nextSlotPosition as an integer >= 1', () => {
        const channel = new Channel('Rock');
        channel.nextSlotPosition = 4;
        expect(channel.nextSlotPosition).toBe(4);

        expect(() => {
          channel.nextSlotPosition = 0;
        }).toThrow('nextSlotPosition must be an integer >= 1');
        expect(() => {
          channel.nextSlotPosition = 2.5;
        }).toThrow('nextSlotPosition must be an integer >= 1');
      });

      it('validates loopOrder as null or a non-empty array of distinct positive integers', () => {
        const channel = new Channel('Rock');
        channel.loopOrder = [3, 1, 2];
        expect(channel.loopOrder).toEqual([3, 1, 2]);

        const input = [2, 1];
        channel.loopOrder = input;
        input.push(99);
        expect(channel.loopOrder).toEqual([2, 1]);
        expect(Object.isFrozen(channel.loopOrder)).toBe(true);
        const leaked = channel.loopOrder as number[];
        expect(() => leaked.push(4)).toThrow();

        channel.loopOrder = null;
        expect(channel.loopOrder).toBeNull();

        expect(() => {
          channel.loopOrder = [];
        }).toThrow('loopOrder must be a non-empty array of positive integers');
        expect(() => {
          channel.loopOrder = [1, 0];
        }).toThrow('loopOrder must be a non-empty array of positive integers');
        expect(() => {
          channel.loopOrder = [1, 1.5];
        }).toThrow('loopOrder must be a non-empty array of positive integers');
        expect(() => {
          channel.loopOrder = [1, 1];
        }).toThrow('loopOrder must contain distinct slot positions');
      });

      it('trims optional claim and voice ids and rejects blank strings', () => {
        const channel = new Channel('Rock');
        channel.storyClaimId = '  claim-1  ';
        expect(channel.storyClaimId).toBe('claim-1');
        channel.storyClaimId = null;
        expect(channel.storyClaimId).toBeNull();

        channel.reporterVoiceId = '  voice-1  ';
        expect(channel.reporterVoiceId).toBe('voice-1');
        channel.reporterVoiceId = null;
        expect(channel.reporterVoiceId).toBeNull();

        expect(() => {
          channel.storyClaimId = '   ';
        }).toThrow('storyClaimId must be a non-empty string or null');
        expect(() => {
          channel.reporterVoiceId = '   ';
        }).toThrow('reporterVoiceId must be a non-empty string or null');
      });

      it('clones story claim and retry dates defensively', () => {
        const channel = new Channel('Rock');
        const claimedAt = new Date('2026-12-17T10:00:00.000Z');
        const retryAt = new Date('2026-12-17T10:05:00.000Z');
        channel.storyClaimedAt = claimedAt;
        channel.storyRetryAt = retryAt;
        claimedAt.setTime(0);
        retryAt.setTime(0);

        expect(channel.storyClaimedAt?.toISOString()).toBe(
          '2026-12-17T10:00:00.000Z',
        );
        expect(channel.storyRetryAt?.toISOString()).toBe(
          '2026-12-17T10:05:00.000Z',
        );

        const leaked = channel.storyClaimedAt;
        leaked?.setTime(0);
        expect(channel.storyClaimedAt?.toISOString()).toBe(
          '2026-12-17T10:00:00.000Z',
        );

        expect(() => {
          channel.storyClaimedAt = new Date('invalid');
        }).toThrow('storyClaimedAt must be a valid Date or null');
        expect(() => {
          channel.storyRetryAt = new Date('invalid');
        }).toThrow('storyRetryAt must be a valid Date or null');

        channel.storyClaimedAt = null;
        channel.storyRetryAt = null;
        expect(channel.storyClaimedAt).toBeNull();
        expect(channel.storyRetryAt).toBeNull();
      });
    });

    it('throws error when setting invalid Date on playheadStartedAt or lastActiveAt', () => {
      const channel = new Channel();
      expect(() => {
        channel.playheadStartedAt = new Date('invalid');
      }).toThrow('playheadStartedAt must be a valid Date or null');

      expect(() => {
        channel.lastActiveAt = new Date('invalid');
      }).toThrow('lastActiveAt must be a valid Date or null');
    });
  });
});
