import { ConfigService } from '@nestjs/config';
import { PipelineWorkerService } from './pipeline-worker.service';
import { LineupService } from './lineup.service';
import { ContentContract } from '../content/content.contract';
import { ContentSource } from '../content/types/source.types';

const NOW = new Date('2026-12-17T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function source(
  kind: ContentSource['kind'],
  id: string,
  overrides: Partial<ContentSource> = {},
): ContentSource {
  return {
    kind,
    id,
    name: id,
    url: `https://example.com/${kind}/${id}`,
    lastCollectedAt: null,
    cooldownUntil: null,
    claimStartedAt: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('PipelineWorkerService', () => {
  let service: PipelineWorkerService;
  const lineup = { listAttachedSources: jest.fn() };
  const content = {
    listSources: jest.fn(),
    ensureCollected: jest.fn(),
  };
  const config = { get: jest.fn() };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.clearAllMocks();
    lineup.listAttachedSources.mockResolvedValue([]);
    content.listSources.mockResolvedValue([]);
    content.ensureCollected.mockResolvedValue(undefined);
    config.get.mockImplementation((key: string) => {
      if (key === 'PIPELINE_SWEEP_MS') return '15000';
      if (key === 'RSS_REFRESH_MINUTES') return '15';
      return null;
    });
    service = new PipelineWorkerService(
      lineup as unknown as LineupService,
      content as unknown as ContentContract,
      config as unknown as ConfigService,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('collects Reddit sources that are new, due after cooldown, or past the raw window', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'new' },
      { kind: 'reddit', id: 'cooldown-passed' },
      { kind: 'reddit', id: 'stale' },
      { kind: 'reddit', id: 'fresh' },
      { kind: 'reddit', id: 'cooling' },
    ]);
    content.listSources.mockResolvedValue([
      source('reddit', 'new'),
      source('reddit', 'cooldown-passed', {
        lastCollectedAt: new Date(NOW.getTime() - 2 * HOUR_MS),
        cooldownUntil: new Date(NOW.getTime() - HOUR_MS),
      }),
      source('reddit', 'stale', {
        lastCollectedAt: new Date(NOW.getTime() - 8 * DAY_MS),
      }),
      source('reddit', 'fresh', {
        lastCollectedAt: new Date(NOW.getTime() - HOUR_MS),
      }),
      source('reddit', 'cooling', {
        lastCollectedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        cooldownUntil: new Date(NOW.getTime() + HOUR_MS),
      }),
      source('reddit', 'unattached'),
    ]);

    await service.sweep();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'reddit', id: 'new' }],
      [{ kind: 'reddit', id: 'cooldown-passed' }],
      [{ kind: 'reddit', id: 'stale' }],
    ]);
    expect(content.ensureCollected).toHaveBeenCalledTimes(3);
    expect(lineup.listAttachedSources).toHaveBeenCalledTimes(1);
    expect(content.listSources).toHaveBeenCalledTimes(1);
  });

  it('collects RSS feeds that are new, due again, or out of cooldown', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'rss', id: 'new' },
      { kind: 'rss', id: 'due' },
      { kind: 'rss', id: 'cooldown-passed' },
      { kind: 'rss', id: 'fresh' },
      { kind: 'rss', id: 'cooling' },
    ]);
    content.listSources.mockResolvedValue([
      source('rss', 'new'),
      source('rss', 'due', {
        lastCollectedAt: new Date(NOW.getTime() - 20 * 60 * 1000),
      }),
      source('rss', 'cooldown-passed', {
        lastCollectedAt: new Date(NOW.getTime() - 5 * 60 * 1000),
        cooldownUntil: new Date(NOW.getTime() - 60 * 1000),
      }),
      source('rss', 'fresh', {
        lastCollectedAt: new Date(NOW.getTime() - 10 * 60 * 1000),
      }),
      source('rss', 'cooling', {
        cooldownUntil: new Date(NOW.getTime() + 60 * 1000),
      }),
    ]);

    await service.sweep();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'rss', id: 'new' }],
      [{ kind: 'rss', id: 'due' }],
      [{ kind: 'rss', id: 'cooldown-passed' }],
    ]);
  });

  it('skips a ref whose source no longer exists', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'gone' },
    ]);
    content.listSources.mockResolvedValue([]);

    await service.sweep();

    expect(content.ensureCollected).not.toHaveBeenCalled();
  });

  it('continues with other sources when triggering one collection fails', async () => {
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'broken' },
      { kind: 'reddit', id: 'healthy' },
    ]);
    content.listSources.mockResolvedValue([
      source('reddit', 'broken'),
      source('reddit', 'healthy'),
    ]);
    content.ensureCollected.mockRejectedValueOnce(new Error('queue down'));

    await expect(service.sweep()).resolves.toBeUndefined();

    expect(content.ensureCollected.mock.calls).toEqual([
      [{ kind: 'reddit', id: 'broken' }],
      [{ kind: 'reddit', id: 'healthy' }],
    ]);
  });

  it('does not overlap a second sweep while the first is still running', async () => {
    let releaseSources: (sources: ContentSource[]) => void = () => undefined;
    content.listSources.mockReturnValueOnce(
      new Promise<ContentSource[]>((resolve) => {
        releaseSources = resolve;
      }),
    );
    lineup.listAttachedSources.mockResolvedValue([
      { kind: 'reddit', id: 'sub-1' },
    ]);

    const first = service.sweep();
    await service.sweep();
    expect(content.listSources).toHaveBeenCalledTimes(1);

    releaseSources([source('reddit', 'sub-1')]);
    await first;
    expect(content.ensureCollected).toHaveBeenCalledWith({
      kind: 'reddit',
      id: 'sub-1',
    });
  });

  it('runs a sweep at startup and every interval until shutdown', () => {
    const sweep = jest.spyOn(service, 'sweep').mockResolvedValue(undefined);

    service.onApplicationBootstrap();
    expect(sweep).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(15000);
    expect(sweep).toHaveBeenCalledTimes(2);

    service.onApplicationShutdown();
    jest.advanceTimersByTime(30000);
    expect(sweep).toHaveBeenCalledTimes(2);
  });
});
