import { StoryMatch } from './story-match.entity';

const when = new Date('2026-12-17T10:00:00.000Z');

describe('StoryMatch entity', () => {
  it('starts with a null score and no evidence filled in', () => {
    const match = new StoryMatch();
    expect(match.id).toBeUndefined();
    expect(match.score).toBeNull();
  });

  it('constructs pair identity, method and method version', () => {
    const match = new StoryMatch(
      ' reddit_post:a|reddit_post:b ',
      'reddit_post',
      ' item-a ',
      'reddit_post',
      ' item-b ',
      'minhash',
      0.91,
      true,
      ' v1 ',
      when,
      'match-1',
    );

    expect(match.id).toBe('match-1');
    expect(match.pairKey).toBe('reddit_post:a|reddit_post:b');
    expect(match.leftKind).toBe('reddit_post');
    expect(match.leftItemId).toBe('item-a');
    expect(match.rightKind).toBe('reddit_post');
    expect(match.rightItemId).toBe('item-b');
    expect(match.method).toBe('minhash');
    expect(match.score).toBe(0.91);
    expect(match.sameStory).toBe(true);
    expect(match.methodVersion).toBe('v1');
    expect(match.createdAt).toEqual(when);
  });

  it('accepts every match method and item kind and rejects unknown values', () => {
    const match = new StoryMatch();
    for (const method of ['exact', 'minhash', 'simhash', 'image'] as const) {
      match.method = method;
      expect(match.method).toBe(method);
    }
    for (const kind of ['reddit_post', 'rss_article'] as const) {
      match.leftKind = kind;
      match.rightKind = kind;
      expect(match.leftKind).toBe(kind);
      expect(match.rightKind).toBe(kind);
    }
    expect(() => {
      match.method = 'llm' as never;
    }).toThrow('Invalid story match method');
    expect(() => {
      match.leftKind = 'tweet' as never;
    }).toThrow('Invalid story match item kind');
    for (const value of [
      () => {
        match.pairKey = '   ';
      },
      () => {
        match.leftItemId = '   ';
      },
      () => {
        match.rightItemId = '   ';
      },
      () => {
        match.methodVersion = '   ';
      },
    ]) {
      expect(value).toThrow(/cannot be empty/);
    }
  });

  it('validates the score and defensive timestamp copy', () => {
    const match = new StoryMatch('reddit_post:a|reddit_post:b');
    match.score = 0;
    match.score = -1.5;
    match.score = null;
    expect(match.score).toBeNull();
    expect(() => {
      match.score = Number.NaN;
    }).toThrow('StoryMatch score must be a finite number or null');
    expect(() => {
      match.score = Number.POSITIVE_INFINITY;
    }).toThrow('StoryMatch score must be a finite number or null');

    const created = new Date('2026-12-17T10:00:00.000Z');
    match.createdAt = created;
    created.setTime(0);
    expect(match.createdAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    const leaked = match.createdAt;
    leaked.setTime(0);
    expect(match.createdAt.toISOString()).toBe('2026-12-17T10:00:00.000Z');
    expect(() => {
      match.createdAt = new Date('invalid');
    }).toThrow('createdAt must be a valid Date');
  });
});
