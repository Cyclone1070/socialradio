import { randomUUID } from 'node:crypto';
import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RequestContext } from '@mikro-orm/core';
import { EntityManager } from '@mikro-orm/postgresql';
import { LineupService } from './lineup.service';
import { ContentContract } from '../content/content.contract';
import { ContentSource, SourceRef } from '../content/types/source.types';
import { SCRAPE_WINDOW_MS } from '../content/scraper.service';
import { StoryContract } from '../story/story.contract';
import { StoryGateOutageError } from '../story/story-gate.service';
import {
  StoryClaimLostError,
  StoryClaimOwnershipGuard,
} from '../story/story-claim.guard';
import { STORY_GATE_RETRY_BASE_SECONDS } from '../story/story.constants';
import { Channel } from './entities/channel.entity';
import type { SlotSource } from './entities/slot-source.entity';
import {
  ChannelSchema,
  SlotSchema,
  SlotSourceSchema,
} from '../infrastructure/database/schemas/channel.schema';
import { createServiceLogger } from '../infrastructure/logging/logging.module';

export const DEFAULT_PIPELINE_SWEEP_MS = 15_000;
export const DEFAULT_RSS_REFRESH_MINUTES = 15;
export const STORY_PREP_CLAIM_STALE_MS = 5 * 60 * 1000;
export const STORY_PREP_CLAIM_RENEW_MS = 60 * 1000;
export const STORY_PREP_RETRY_BASE_SECONDS = STORY_GATE_RETRY_BASE_SECONDS;

function refKey(ref: SourceRef): string {
  return `${ref.kind}:${ref.id}`;
}

function sourceRefFromSlotSource(source: SlotSource): SourceRef | null {
  const id = source.redditSourceId ?? source.rssFeedId;
  if (!id) return null;
  return { kind: source.sourceKind, id };
}

function uniqueSourceRefs(sources: readonly SlotSource[]): SourceRef[] {
  const byKey = new Map<string, SourceRef>();
  for (const source of sources) {
    const ref = sourceRefFromSlotSource(source);
    if (ref) byKey.set(refKey(ref), ref);
  }
  return [...byKey.values()].sort(
    (left, right) =>
      left.kind.localeCompare(right.kind) || left.id.localeCompare(right.id),
  );
}

function hasLineup(channel: Channel): boolean {
  const order = channel.loopOrder;
  return order !== null && order.length > 0;
}

/**
 * Poll-only background sweeper for the content pipeline.
 *
 * Each sweep collects due attached sources, evolves story state, then prepares
 * stories for every channel with a line-up. Story preparation takes a per-
 * channel conditional claim lease so concurrent workers cannot prepare the same
 * channel at once; preparation failures update the channel retry mark and never
 * park stories directly.
 */
@Injectable()
export class PipelineWorkerService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = createServiceLogger(PipelineWorkerService.name);
  private readonly sweepMs: number;
  private readonly rssRefreshMs: number;
  private sweepTimer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(
    private readonly lineup: LineupService,
    private readonly content: ContentContract,
    private readonly story: StoryContract,
    private readonly config: ConfigService,
    private readonly em: EntityManager,
  ) {
    this.sweepMs = this.number('PIPELINE_SWEEP_MS', DEFAULT_PIPELINE_SWEEP_MS);
    this.rssRefreshMs =
      60_000 * this.number('RSS_REFRESH_MINUTES', DEFAULT_RSS_REFRESH_MINUTES);
  }

  onApplicationBootstrap(): void {
    this.logger.info(
      { sweepMs: this.sweepMs, rssRefreshMs: this.rssRefreshMs },
      'pipeline worker starting',
    );
    this.sweepTimer = setInterval(() => {
      void this.sweep();
    }, this.sweepMs);
    this.sweepTimer.unref?.();
    void this.sweep();
  }

  onApplicationShutdown(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
  }

  /**
   * One pass: collect due sources, sweep story state, then prepare each
   * channel whose line-up retry mark is due.
   */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      // The worker is not serving an HTTP request, so it opens its own
      // MikroORM context. Injected services resolve their EntityManagers
      // from this context; using the global manager is deliberately rejected.
      await RequestContext.create(this.em, async () => {
        const now = new Date();
        try {
          await this.collectDueSources(now);
        } catch (err: unknown) {
          this.logger.warn({ err }, 'pipeline sweep failed to load sources');
        }
        try {
          await this.story.sweep(now);
        } catch (err: unknown) {
          this.logger.warn({ err }, 'story sweep failed during pipeline sweep');
        }
        try {
          await this.prepareLineupChannels(now);
        } catch (err: unknown) {
          this.logger.warn({ err }, 'story preparation sweep failed');
        }
      });
    } finally {
      this.sweeping = false;
    }
  }

  private async collectDueSources(now: Date): Promise<void> {
    const [refs, sources] = await Promise.all([
      this.lineup.listAttachedSources(),
      this.content.listSources(),
    ]);
    const byKey = new Map<string, ContentSource>();
    for (const source of sources) byKey.set(refKey(source), source);
    const nowMs = now.getTime();

    for (const ref of refs) {
      const source = byKey.get(refKey(ref));
      if (!source || !this.isDue(source, nowMs)) continue;
      try {
        await this.content.ensureCollected(ref);
      } catch (err: unknown) {
        this.logger.warn(
          { ref, err },
          'source collection failed during pipeline sweep',
        );
      }
    }
  }

  private async prepareLineupChannels(now: Date): Promise<void> {
    const channels = await this.em.getRepository(ChannelSchema).find({});
    for (const channel of channels) {
      if (!hasLineup(channel)) continue;
      try {
        await this.prepareChannelIfDue(channel, now);
      } catch (err: unknown) {
        this.logger.warn(
          { channelId: channel.id, err },
          'story preparation failed for channel',
        );
      }
    }
  }

  private async prepareChannelIfDue(
    channel: Channel,
    now: Date,
  ): Promise<void> {
    const retryAt = channel.storyRetryAt;
    if (retryAt !== null && retryAt.getTime() > now.getTime()) return;

    const token = randomUUID();
    const won = await this.acquireStoryClaim(channel.id, token, now);
    if (!won) return;
    await this.prepareClaimedChannel(channel.id, token, now);
  }

  private async acquireStoryClaim(
    channelId: string,
    token: string,
    now: Date,
  ): Promise<boolean> {
    const staleBefore = new Date(now.getTime() - STORY_PREP_CLAIM_STALE_MS);
    const updated = await this.em.getRepository(ChannelSchema).nativeUpdate(
      {
        id: channelId,
        $and: [
          {
            $or: [
              { storyClaimId: null },
              { storyClaimedAt: null },
              { storyClaimedAt: { $lte: staleBefore } },
            ],
          },
          {
            $or: [{ storyRetryAt: null }, { storyRetryAt: { $lte: now } }],
          },
        ],
      },
      { storyClaimId: token, storyClaimedAt: now },
    );
    return updated > 0;
  }

  private async prepareClaimedChannel(
    channelId: string,
    token: string,
    now: Date,
  ): Promise<void> {
    const guard = this.createStoryClaimGuard(channelId, token);
    let renewal: ReturnType<typeof setInterval> | undefined;
    try {
      renewal = this.startClaimRenewal(channelId, token, guard);
      const sources = await this.loadChannelSources(channelId);
      await guard.assertHeld();
      await this.story.prepareStories({
        channelId,
        sources,
        claimGuard: guard,
      });
      await guard.assertHeld();
      await this.releaseStoryClaim(channelId, token, { clearRetry: true });
    } catch (err: unknown) {
      if (err instanceof StoryClaimLostError) {
        this.logger.warn(
          { channelId },
          'story preparation stopped after losing its claim',
        );
        try {
          await this.releaseStoryClaim(channelId, token, {});
        } catch (releaseErr: unknown) {
          this.logger.warn(
            { channelId, err: releaseErr },
            'failed to release channel story claim',
          );
        }
        return;
      }
      const retryAfterSeconds =
        err instanceof StoryGateOutageError
          ? err.retryAfterSeconds
          : STORY_PREP_RETRY_BASE_SECONDS;
      this.logger.warn(
        { channelId, err },
        'story preparation failed during pipeline sweep',
      );
      try {
        await this.releaseStoryClaim(channelId, token, {
          retryAt: new Date(now.getTime() + retryAfterSeconds * 1000),
        });
      } catch (releaseErr: unknown) {
        this.logger.warn(
          { channelId, err: releaseErr },
          'failed to release channel story claim',
        );
      }
    } finally {
      if (renewal) clearInterval(renewal);
    }
  }

  private startClaimRenewal(
    channelId: string,
    token: string,
    guard: StoryClaimOwnershipGuard,
  ): ReturnType<typeof setInterval> {
    const timer = setInterval(() => {
      void this.em
        .getRepository(ChannelSchema)
        .nativeUpdate(
          { id: channelId, storyClaimId: token },
          { storyClaimedAt: new Date() },
        )
        .then(
          (updated) => {
            if (updated === 0) {
              guard.markLost();
              clearInterval(timer);
            }
          },
          (err: unknown) => {
            this.logger.warn({ channelId, err }, 'story claim renewal failed');
          },
        );
    }, STORY_PREP_CLAIM_RENEW_MS);
    timer.unref?.();
    return timer;
  }

  private createStoryClaimGuard(
    channelId: string,
    token: string,
  ): StoryClaimOwnershipGuard {
    return new StoryClaimOwnershipGuard(async () => {
      const staleBefore = new Date(Date.now() - STORY_PREP_CLAIM_STALE_MS);
      const held = await this.em.getRepository(ChannelSchema).count({
        id: channelId,
        storyClaimId: token,
        storyClaimedAt: { $gt: staleBefore },
      });
      return held > 0;
    });
  }

  private async loadChannelSources(channelId: string): Promise<SourceRef[]> {
    const slots = await this.em.getRepository(SlotSchema).find({ channelId });
    if (slots.length === 0) return [];
    const slotSources = await this.em
      .getRepository(SlotSourceSchema)
      .find({ slotId: { $in: slots.map((slot) => slot.id) } });
    return uniqueSourceRefs(slotSources);
  }

  private async releaseStoryClaim(
    channelId: string,
    token: string,
    options: { clearRetry?: boolean; retryAt?: Date },
  ): Promise<void> {
    const data: {
      storyClaimId: null;
      storyClaimedAt: null;
      storyRetryAt?: Date | null;
    } = {
      storyClaimId: null,
      storyClaimedAt: null,
    };
    if (options.clearRetry) data.storyRetryAt = null;
    else if (options.retryAt !== undefined) data.storyRetryAt = options.retryAt;

    await this.em
      .getRepository(ChannelSchema)
      .nativeUpdate({ id: channelId, storyClaimId: token }, data);
  }

  private isDue(source: ContentSource, nowMs: number): boolean {
    if (source.cooldownUntil) {
      return source.cooldownUntil.getTime() <= nowMs;
    }
    if (!source.lastCollectedAt) return true;
    const interval =
      source.kind === 'rss' ? this.rssRefreshMs : SCRAPE_WINDOW_MS;
    return nowMs - source.lastCollectedAt.getTime() >= interval;
  }

  private number(name: string, fallback: number): number {
    const raw = this.config.get<string>(name);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}
