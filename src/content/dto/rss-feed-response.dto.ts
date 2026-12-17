import { RssFeed } from '../entities/rss-feed.entity';

export class RssFeedResponseDto {
  id: string;
  name: string;
  url: string;
  lastFetchedAt: Date | null;
  fetchStartedAt: Date | null;
  fetchCooldownUntil: Date | null;
  createdAt: Date;
}

export function toRssFeedResponse(feed: RssFeed): RssFeedResponseDto {
  return {
    id: feed.id,
    name: feed.name,
    url: feed.url,
    lastFetchedAt: feed.lastFetchedAt,
    fetchStartedAt: feed.fetchStartedAt,
    fetchCooldownUntil: feed.fetchCooldownUntil,
    createdAt: feed.createdAt,
  };
}
