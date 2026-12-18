import type { StoryItemMaterial } from './types/story.types';
import { storyImagePaths } from './stored-story-images';

function material(
  media: StoryItemMaterial['payload']['media'],
  snapshotImages: NonNullable<
    StoryItemMaterial['payload']['linkSnapshot']
  >['images'] = [],
): StoryItemMaterial {
  return {
    itemKind: 'reddit_post',
    itemId: 'post-1',
    sourceKind: 'reddit',
    sourceId: 'sub-1',
    sourceName: 'r/news',
    title: 'A full story title about the local ferry',
    url: 'https://www.reddit.com/r/news/comments/abc/post/',
    author: 'op',
    score: 10,
    publishedAt: new Date('2026-12-16T08:00:00.000Z'),
    payload: {
      postKind: 'image',
      body: 'Complete body with enough detail for the gate.',
      comments: [],
      linkSnapshot: {
        status: 'ok',
        canonicalUrl: 'https://example.com/story',
        finalUrl: 'https://example.com/story',
        title: 'Linked page',
        siteName: 'Example',
        author: null,
        publishedAt: null,
        text: 'Linked page text.',
        truncated: false,
        images: snapshotImages,
        failureCode: null,
        contentHash: 'hash',
      },
      media,
    },
  };
}

function media(
  id: string,
  position: number,
  mediaKind: StoryItemMaterial['payload']['media'][number]['mediaKind'],
  overrides: Partial<StoryItemMaterial['payload']['media'][number]> = {},
): StoryItemMaterial['payload']['media'][number] {
  return {
    id,
    position,
    mediaKind,
    sourceUrl: 'https://cdn.example.com/image',
    storedPath: 'reddit/images/' + id + '.png',
    sha256: 'a'.repeat(64),
    width: 10,
    height: 10,
    fetchStatus: 'stored',
    ...overrides,
  };
}

describe('storyImagePaths', () => {
  it('collects ordered unique stored image paths across included items', () => {
    const first = material(
      [
        media('image-one', 0, 'image'),
        media('video', 1, 'video', {
          storedPath: null,
          fetchStatus: 'metadata_only',
        }),
        media('failed', 2, 'image', {
          storedPath: null,
          fetchStatus: 'failed',
        }),
        media('preview', 3, 'link_preview'),
        media('image-one-copy', 4, 'image', {
          storedPath: 'reddit/images/image-one.png',
        }),
      ],
      [
        {
          position: 0,
          storedPath: 'reddit/images/preview.png',
          sha256: 'b'.repeat(64),
          width: 10,
          height: 10,
          caption: 'caption',
          fetchStatus: 'stored',
        },
        {
          position: 1,
          storedPath: 'reddit/images/failed-snapshot.png',
          sha256: null,
          width: null,
          height: null,
          caption: null,
          fetchStatus: 'failed',
        },
        {
          position: 2,
          storedPath: null,
          sha256: null,
          width: null,
          height: null,
          caption: null,
          fetchStatus: 'metadata_only',
        },
      ],
    );
    const second = material([media('second-image', 0, 'image')]);

    expect(storyImagePaths([first, second])).toEqual([
      'reddit/images/image-one.png',
      'reddit/images/preview.png',
      'reddit/images/second-image.png',
    ]);
  });

  it('returns no paths for empty material', () => {
    expect(storyImagePaths([])).toEqual([]);
  });
});
