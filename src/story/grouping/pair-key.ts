import type { ContentItem } from '../../content/types/content-item.types';

export type ItemKeyRef = Pick<ContentItem, 'kind' | 'itemId'>;

/** Canonical `<kind>:<itemId>` key for one raw content item. */
export function itemKey(kind: ItemKeyRef['kind'], itemId: string): string {
  return `${kind}:${itemId}`;
}

/**
 * Canonical pair key for two raw items: the two kind:id keys sorted
 * lexicographically and joined with `|`, independent of argument order.
 */
export function pairKey(left: ItemKeyRef, right: ItemKeyRef): string {
  const leftKey = itemKey(left.kind, left.itemId);
  const rightKey = itemKey(right.kind, right.itemId);
  return leftKey <= rightKey
    ? `${leftKey}|${rightKey}`
    : `${rightKey}|${leftKey}`;
}
