import { XMLParser, XMLValidator } from 'fast-xml-parser';

export class RssParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RssParseError';
  }
}

export interface ParsedRssItem {
  guid: string | null;
  title: string;
  link: string | null;
  summary: string;
  content: string | null;
  author: string | null;
  publishedAt: Date | null;
}

export interface ParsedRssFeed {
  title: string | null;
  items: ParsedRssItem[];
}

export interface ParseRssFeedOptions {
  baseUrl?: string;
}

const parser = new XMLParser({
  attributeNamePrefix: '@_',
  ignoreAttributes: false,
  removeNSPrefix: true,
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name: string) => name === 'item' || name === 'entry',
});

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function textOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = textOf(entry);
      if (text) return text;
    }
    return null;
  }
  if (typeof value === 'object') {
    return textOf((value as Record<string, unknown>)['#text']);
  }
  return null;
}

function resolveLink(raw: string, baseUrl?: string): string | null {
  if (!baseUrl) return raw;
  try {
    return new URL(raw, baseUrl).toString();
  } catch {
    return null;
  }
}

function linkOf(value: unknown, baseUrl?: string): string | null {
  for (const entry of asArray(value)) {
    if (typeof entry === 'string') {
      const raw = entry.trim();
      if (raw) return resolveLink(raw, baseUrl);
      continue;
    }
    const record = asRecord(entry);
    if (!record) continue;
    const rel = textOf(record['@_rel'])?.toLowerCase();
    const href = textOf(record['@_href']);
    if (href && (!rel || rel === 'alternate')) {
      return resolveLink(href, baseUrl);
    }
  }
  return null;
}

function authorOf(value: unknown): string | null {
  for (const entry of asArray(value)) {
    if (typeof entry === 'string') {
      const name = textOf(entry);
      if (name) return name;
      continue;
    }
    const record = asRecord(entry);
    if (!record) continue;
    const name = textOf(record.name) ?? textOf(record['#text']);
    if (name) return name;
  }
  return null;
}

function parseDate(...values: unknown[]): Date | null {
  for (const value of values) {
    const text = textOf(value);
    if (!text) continue;
    const date = new Date(text);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return null;
}

function mapItem(
  item: Record<string, unknown>,
  feedTitle: string | null,
  baseUrl?: string,
): ParsedRssItem | null {
  const link = linkOf(item.link, baseUrl);
  const guid = textOf(item.guid) ?? textOf(item.id);
  if (!link && !guid) return null;

  return {
    guid,
    title: textOf(item.title) ?? feedTitle ?? '',
    link,
    summary: textOf(item.description) ?? textOf(item.summary) ?? '',
    content: textOf(item.encoded) ?? textOf(item.content),
    author: textOf(item.creator) ?? authorOf(item.author),
    publishedAt: parseDate(
      item.pubDate,
      item.published,
      item.updated,
      item.date,
    ),
  };
}

export function parseRssFeed(
  xml: string,
  options: ParseRssFeedOptions = {},
): ParsedRssFeed {
  if (XMLValidator.validate(xml) !== true) {
    throw new RssParseError('Feed is not well-formed XML');
  }

  const document = asRecord(parser.parse(xml) as unknown);
  if (!document) throw new RssParseError('Feed has no root element');

  const rss = asRecord(document.rss);
  const atom = asRecord(document.feed);
  const root = rss ?? atom;
  if (!root) throw new RssParseError('Unsupported feed format');

  const channel = rss ? asRecord(rss.channel) : null;
  if (rss && !channel) throw new RssParseError('RSS feed is missing a channel');

  const container = channel ?? root;
  const feedTitle = textOf(container.title);
  const rawItems = asArray(rss ? container.item : container.entry);
  const items = rawItems.flatMap((entry) => {
    const record = asRecord(entry);
    if (!record) return [];
    const mapped = mapItem(record, feedTitle, options.baseUrl);
    return mapped ? [mapped] : [];
  });

  return { title: feedTitle, items };
}
