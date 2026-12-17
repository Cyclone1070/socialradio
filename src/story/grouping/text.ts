import { createHash } from 'node:crypto';
import type {
  ContentItem,
  RedditContentItem,
  RssContentItem,
} from '../../content/types/content-item.types';
import { GROUPING_CONSTANTS } from './constants';

const PUNCTUATION_OR_SYMBOL = /[\p{P}\p{S}]+/gu;
const WHITESPACE = /\s+/gu;

function joinParts(parts: ReadonlyArray<string | null | undefined>): string {
  return parts
    .filter(
      (part): part is string => typeof part === 'string' && part.length > 0,
    )
    .join('\n');
}

function redditItemText(item: RedditContentItem): string {
  const parts: Array<string | null | undefined> = [
    item.title,
    item.material.body,
  ];
  for (const comment of item.material.comments) {
    parts.push(comment.author, comment.body);
  }
  if (item.material.linkSnapshot !== null) {
    parts.push(item.material.linkSnapshot.text);
  }
  return joinParts(parts);
}

function rssItemText(item: RssContentItem): string {
  return joinParts([
    item.title,
    item.material.summary,
    item.material.content,
    item.material.publication,
  ]);
}

/**
 * Concatenates the complete stored material for grouping: no excerpts and no
 * first-N-character truncation.
 */
export function itemText(item: ContentItem): string {
  if (item.kind === 'reddit_post') {
    return redditItemText(item);
  }
  return rssItemText(item);
}

/**
 * Lowercases, applies Unicode NFKC, and reduces punctuation and whitespace
 * runs to single spaces so cosmetic edits compare equal.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(PUNCTUATION_OR_SYMBOL, ' ')
    .replace(WHITESPACE, ' ')
    .trim();
}

export function textHash(text: string): string {
  return createHash('sha256').update(normalizeText(text), 'utf8').digest('hex');
}

export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  return normalized.length === 0 ? [] : normalized.split(' ');
}

/**
 * Builds the set of consecutive word shingles. Text shorter than the shingle
 * size has no shingles.
 */
export function wordShingles(
  text: string,
  size: number = GROUPING_CONSTANTS.text.shingleSize,
): Set<string> {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('Shingle size must be a positive integer');
  }
  const tokens = tokenize(text);
  const shingles = new Set<string>();
  if (tokens.length < size) {
    return shingles;
  }
  for (let start = 0; start <= tokens.length - size; start += 1) {
    shingles.add(tokens.slice(start, start + size).join(' '));
  }
  return shingles;
}
