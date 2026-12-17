import {
  PARKED_REASONS,
  QUALITY_VERDICTS,
  STORY_GATE_BAD_REASON_CODES,
  STORY_GATE_GOOD_REASON_CODES,
  STORY_GATE_PASS_SCORE,
  STORY_GATE_REASON_CODES,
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
    expect(QUALITY_VERDICTS).toEqual(['good', 'bad']);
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

  it('keeps the initial gate pass score and combines its reason codes', () => {
    expect(STORY_GATE_PASS_SCORE).toBe(60);
    expect(STORY_GATE_REASON_CODES).toEqual([
      ...STORY_GATE_GOOD_REASON_CODES,
      ...STORY_GATE_BAD_REASON_CODES,
    ]);
    expect(new Set(STORY_GATE_REASON_CODES).size).toBe(
      STORY_GATE_REASON_CODES.length,
    );
    for (const code of STORY_GATE_REASON_CODES) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
    }
    expect(STORY_GATE_GOOD_REASON_CODES).toContain('clear_stakes');
    expect(STORY_GATE_BAD_REASON_CODES).toContain('outrage_bait');
  });
});
