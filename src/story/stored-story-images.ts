import type { StoryItemMaterial } from './types/story.types';

/** Ordered, unique stored raster paths attached to a story's included items. */
export function storyImagePaths(items: readonly StoryItemMaterial[]): string[] {
  const seen = new Set<string>();
  const paths: string[] = [];
  const add = (fetchStatus: string, storedPath: string | null): void => {
    if (fetchStatus !== 'stored') return;
    const path = storedPath?.trim();
    if (!path || seen.has(path)) return;
    seen.add(path);
    paths.push(path);
  };
  for (const item of items) {
    const media = [...item.payload.media].sort(
      (left, right) => left.position - right.position,
    );
    for (const entry of media) {
      if (entry.mediaKind === 'video') continue;
      add(entry.fetchStatus, entry.storedPath);
    }
    const images = [...(item.payload.linkSnapshot?.images ?? [])].sort(
      (left, right) => left.position - right.position,
    );
    for (const image of images) add(image.fetchStatus, image.storedPath);
  }
  return paths;
}
