import {
  PARKED_REASONS,
  STORY_ITEM_KINDS,
  STORY_KINDS,
  STORY_MATCH_METHODS,
  STORY_STATUSES,
} from './story.types';

describe('story type constants', () => {
  it('exposes the enum values the story schema and validation share', () => {
    expect(STORY_KINDS).toEqual(['call_in', 'news_roundup']);
    expect(STORY_STATUSES).toEqual([
      'open',
      'approved',
      'parked',
      'held',
      'aired',
    ]);
    expect(STORY_ITEM_KINDS).toEqual(['reddit_post', 'rss_article']);
    expect(PARKED_REASONS).toEqual([
      'precheck_failed',
      'gate_failed',
      'stale',
      'duplicate',
      'writer_rejected',
    ]);
    expect(STORY_MATCH_METHODS).toEqual([
      'exact',
      'minhash',
      'simhash',
      'image',
    ]);
  });
});
