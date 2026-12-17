import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LineupService } from './lineup.service';
import { ContentContract } from '../content/content.contract';
import { ContentSource, SourceRef } from '../content/types/source.types';
import { SCRAPE_WINDOW_MS } from '../content/scraper.service';
import { createServiceLogger } from '../infrastructure/logging/logging.module';

export const DEFAULT_PIPELINE_SWEEP_MS = 15_000;
export const DEFAULT_RSS_REFRESH_MINUTES = 15;

function refKey(ref: SourceRef): string {
  return `${ref.kind}:${ref.id}`;
}

/**
 * Poll-only background sweeper for the content pipeline.
 *
 * Slice 1 collects the sources attached to line-up slots. Story preparation
 * and state cleanup join this loop as their slices land.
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
    private readonly config: ConfigService,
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

  /** One pass: collect every attached source whose own due time has arrived. */
  async sweep(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const [refs, sources] = await Promise.all([
        this.lineup.listAttachedSources(),
        this.content.listSources(),
      ]);
      const byKey = new Map<string, ContentSource>();
      for (const source of sources) byKey.set(refKey(source), source);
      const nowMs = Date.now();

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
    } catch (err: unknown) {
      this.logger.warn({ err }, 'pipeline sweep failed to load sources');
    } finally {
      this.sweeping = false;
    }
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
