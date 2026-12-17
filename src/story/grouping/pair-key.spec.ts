import type { ContentItem } from '../../content/types/content-item.types';
import { itemKey, pairKey } from './pair-key';

function ref(
  kind: ContentItem['kind'],
  itemId: string,
): Pick<ContentItem, 'kind' | 'itemId'> {
  return { kind, itemId };
}

describe('grouping pair keys', () => {
  it('builds a kind:id item key', () => {
    expect(itemKey('reddit_post', 'post-1')).toBe('reddit_post:post-1');
    expect(itemKey('rss_article', 'article-1')).toBe('rss_article:article-1');
  });

  it('builds the same pair key regardless of argument order', () => {
    const post = ref('reddit_post', 'post-1');
    const article = ref('rss_article', 'article-1');
    expect(pairKey(post, article)).toBe(pairKey(article, post));
    expect(pairKey(post, article)).toBe(
      'reddit_post:post-1|rss_article:article-1',
    );
  });

  it('sorts same-kind items by their id without changing behavior', () => {
    const later = ref('reddit_post', 'z-post');
    const earlier = ref('reddit_post', 'a-post');
    expect(pairKey(later, earlier)).toBe(
      'reddit_post:a-post|reddit_post:z-post',
    );
    expect(pairKey(earlier, later)).toBe(pairKey(later, earlier));
  });

  it('keeps the same key for the same item compared with itself', () => {
    const post = ref('reddit_post', 'post-1');
    expect(pairKey(post, post)).toBe('reddit_post:post-1|reddit_post:post-1');
  });

  it('ignores every other item field when building keys', () => {
    const first = {
      ...ref('rss_article', 'article-1'),
      title: 'One',
      url: 'https://example.com/one',
    };
    const second = {
      ...ref('rss_article', 'article-2'),
      title: 'Two',
      url: 'https://example.com/two',
    };
    expect(pairKey(first, second)).toBe(
      pairKey(ref('rss_article', 'article-1'), ref('rss_article', 'article-2')),
    );
  });

  it('distinguishes kinds that share an item id', () => {
    expect(
      pairKey(ref('reddit_post', 'same'), ref('reddit_post', 'other')),
    ).not.toBe(
      pairKey(ref('rss_article', 'same'), ref('reddit_post', 'other')),
    );
  });

  it('is stable across repeated calls with fresh objects', () => {
    const left = ref('reddit_post', 'post-1');
    const right = ref('reddit_post', 'post-2');
    const first = pairKey(left, right);
    const second = pairKey(
      ref('reddit_post', 'post-2'),
      ref('reddit_post', 'post-1'),
    );
    expect(second).toBe(first);
  });
});
