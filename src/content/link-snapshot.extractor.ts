import * as path from 'node:path';
import { Readability } from '@mozilla/readability';
import { JSDOM } from 'jsdom';
import type { LinkSnapshotFailureCode } from './types/link-snapshot.types';

export const MAX_LINK_TEXT_CHARS = 20_000;
export const MAX_LINK_IMAGES = 5;
export const MAX_LINK_IMAGE_CAPTION_CHARS = 500;
export const MAX_PDF_PAGES = 50;
/** Readability below this many characters triggers the defuddle/node fallback. */
export const MIN_READABILITY_TEXT_CHARS = 400;
/** Anything shorter than this is treated as an empty/blocked page. */
export const MIN_EXTRACTED_TEXT_CHARS = 20;

const AUTH_WALL_PATTERN =
  /(sign in|log in|login to|log in to|access denied|subscribe to (continue|read)|create an account|members only|login required)/i;
const JS_ONLY_PATTERN =
  /(enable javascript|javascript is (required|disabled)|turn on javascript|checking your browser|just a moment)/i;

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);
const SKIP_TAGS = new Set([
  'CANVAS',
  'HEAD',
  'IFRAME',
  'LINK',
  'META',
  'NOSCRIPT',
  'SCRIPT',
  'STYLE',
  'SVG',
  'TEMPLATE',
  'TITLE',
]);

export interface ExtractedLinkImage {
  url: string;
  caption: string | null;
}

export interface ExtractedLinkContent {
  status: 'ok' | 'failed';
  failureCode: LinkSnapshotFailureCode | null;
  title: string | null;
  siteName: string | null;
  author: string | null;
  publishedAt: string | null;
  text: string | null;
  images: ExtractedLinkImage[];
}

interface HtmlInspection {
  document: Document;
  titleTag: string | null;
  visibleText: string;
  noscriptText: string;
  hasScript: boolean;
  metaTitle: string | null;
  metaSiteName: string | null;
  metaAuthor: string | null;
  metaPublishedAt: string | null;
}

interface ContentAnalysis {
  text: string;
  images: ExtractedLinkImage[];
}

function failed(failureCode: LinkSnapshotFailureCode): ExtractedLinkContent {
  return {
    status: 'failed',
    failureCode,
    title: null,
    siteName: null,
    author: null,
    publishedAt: null,
    text: null,
    images: [],
  };
}

function cleanOptional(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed || null;
}

function parsePublishedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function hostnameOf(finalUrl: string): string | null {
  try {
    return new URL(finalUrl).hostname.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

function metaContent(document: Document, selectors: string[]): string | null {
  for (const selector of selectors) {
    const content = document
      .querySelector(selector)
      ?.getAttribute('content')
      ?.trim();
    if (content) return content;
  }
  return null;
}

function inspectHtml(html: string, finalUrl: string): HtmlInspection {
  const dom = new JSDOM(html, { url: finalUrl });
  const document = dom.window.document;
  const metaTitle = metaContent(document, [
    'meta[property="og:title"]',
    'meta[name="twitter:title"]',
  ]);
  const metaSiteName = metaContent(document, [
    'meta[property="og:site_name"]',
    'meta[name="application-name"]',
  ]);
  const metaAuthor = metaContent(document, [
    'meta[name="author"]',
    'meta[property="article:author"]',
  ]);
  const metaPublishedAt = parsePublishedAt(
    metaContent(document, [
      'meta[property="article:published_time"]',
      'meta[name="pubdate"]',
      'meta[name="date"]',
      'meta[name="publish-date"]',
      'meta[property="og:published_time"]',
    ]),
  );
  const titleTag = cleanOptional(document.title);
  const noscriptText = cleanOptional(
    Array.from(document.querySelectorAll('noscript'))
      .map((node) => node.textContent ?? '')
      .join(' '),
  );
  document
    .querySelectorAll('script, style, noscript, template, svg')
    .forEach((node) => node.remove());
  const visibleText = cleanOptional(document.body?.textContent ?? '') ?? '';
  return {
    document,
    titleTag,
    visibleText,
    noscriptText: noscriptText ?? '',
    hasScript: /<script\b/i.test(html),
    metaTitle,
    metaSiteName,
    metaAuthor,
    metaPublishedAt,
  };
}

export function normalizeLinkText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function truncateLinkText(
  text: string,
  maxChars = MAX_LINK_TEXT_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  const slice = text.slice(0, maxChars);
  const minBoundary = Math.floor(maxChars / 2);
  const paragraph = slice.lastIndexOf('\n\n');
  if (paragraph >= minBoundary) {
    return { text: slice.slice(0, paragraph).trimEnd(), truncated: true };
  }
  const line = slice.lastIndexOf('\n');
  if (line >= minBoundary) {
    return { text: slice.slice(0, line).trimEnd(), truncated: true };
  }
  const space = slice.lastIndexOf(' ');
  if (space >= minBoundary) {
    return { text: slice.slice(0, space).trimEnd(), truncated: true };
  }
  return { text: slice.trimEnd(), truncated: true };
}

function textFromElement(root: Element): string {
  const paragraphs: string[] = [];
  let current = '';
  const flush = (): void => {
    const cleaned = current.replace(/\s+/g, ' ').trim();
    if (cleaned) paragraphs.push(cleaned);
    current = '';
  };
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      current += node.nodeValue ?? '';
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    if (tag === 'BR') {
      flush();
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of Array.from(element.childNodes)) visit(child);
    if (block) flush();
  };
  for (const child of Array.from(root.childNodes)) visit(child);
  flush();
  return normalizeLinkText(paragraphs.join('\n\n'));
}

function imagesFromContent(
  root: Element,
  baseUrl: string,
): ExtractedLinkImage[] {
  const images: ExtractedLinkImage[] = [];
  const seen = new Set<string>();
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (images.length >= MAX_LINK_IMAGES) break;
    let raw =
      img.getAttribute('src')?.trim() ??
      img.getAttribute('data-src')?.trim() ??
      '';
    if (!raw || raw.startsWith('data:')) {
      raw = img.getAttribute('data-src')?.trim() ?? '';
    }
    if (!raw || raw.startsWith('data:')) continue;
    let resolved: URL;
    try {
      resolved = new URL(raw, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      continue;
    }
    const width = Number(img.getAttribute('width'));
    const height = Number(img.getAttribute('height'));
    if (
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0 &&
      (width < 64 || height < 64)
    ) {
      continue;
    }
    const url = resolved.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    const figureCaption = cleanOptional(
      img.closest('figure')?.querySelector('figcaption')?.textContent,
    );
    const caption =
      figureCaption ??
      cleanOptional(img.getAttribute('alt')) ??
      cleanOptional(img.getAttribute('title'));
    images.push({
      url,
      caption: caption ? caption.slice(0, MAX_LINK_IMAGE_CAPTION_CHARS) : null,
    });
  }
  return images;
}

function analyzeContentHtml(
  contentHtml: string,
  baseUrl: string,
): ContentAnalysis {
  if (!contentHtml.trim()) return { text: '', images: [] };
  const dom = new JSDOM(
    `<!doctype html><html><body>${contentHtml}</body></html>`,
    { url: baseUrl },
  );
  const root = dom.window.document.body;
  return {
    text: textFromElement(root),
    images: imagesFromContent(root, baseUrl),
  };
}

function nodeRequire(): NodeJS.Require {
  const moduleApi = process.getBuiltinModule('module');
  if (!moduleApi) throw new Error('Node module API is unavailable');
  return moduleApi.createRequire(__filename);
}

function loadDefuddleNode(): typeof import('defuddle/node') {
  const load = nodeRequire();
  const entrypoint = path.join(
    path.dirname(load.resolve('defuddle')),
    'node.js',
  );
  return load(entrypoint) as typeof import('defuddle/node');
}

function loadUnpdf(): typeof import('unpdf') {
  return nodeRequire()('unpdf') as typeof import('unpdf');
}

function classifyFailure(inspection: HtmlInspection): LinkSnapshotFailureCode {
  const haystack = [
    inspection.titleTag ?? '',
    inspection.visibleText,
    inspection.noscriptText,
  ]
    .join('\n')
    .toLowerCase();
  if (AUTH_WALL_PATTERN.test(haystack)) return 'auth_wall';
  if (JS_ONLY_PATTERN.test(haystack)) return 'js_only';
  if (inspection.hasScript && inspection.visibleText.length < 20) {
    return 'js_only';
  }
  return 'empty';
}

function looksLikeWall(inspection: HtmlInspection): boolean {
  const haystack = [
    inspection.titleTag ?? '',
    inspection.visibleText,
    inspection.noscriptText,
  ]
    .join('\n')
    .toLowerCase();
  return AUTH_WALL_PATTERN.test(haystack) || JS_ONLY_PATTERN.test(haystack);
}

async function extractHtml(
  html: string,
  finalUrl: string,
): Promise<ExtractedLinkContent> {
  const inspection = inspectHtml(html, finalUrl);

  let text = '';
  let images: ExtractedLinkImage[] = [];
  let title: string | null = null;
  let siteName: string | null = inspection.metaSiteName;
  let author: string | null = inspection.metaAuthor;
  let publishedAt: string | null = inspection.metaPublishedAt;

  try {
    const dom = new JSDOM(html, { url: finalUrl });
    const readable = new Readability(dom.window.document).parse();
    if (readable) {
      const analyzed = analyzeContentHtml(readable.content ?? '', finalUrl);
      text = analyzed.text;
      images = analyzed.images;
      title = cleanOptional(readable.title);
      siteName =
        inspection.metaSiteName ?? cleanOptional(readable.siteName) ?? siteName;
      author =
        inspection.metaAuthor ?? cleanOptional(readable.byline) ?? author;
    }
  } catch {
    // Fall through to defuddle and the failure classifications below.
  }

  if (text.length < MIN_READABILITY_TEXT_CHARS) {
    try {
      const { Defuddle } = loadDefuddleNode();
      const dom = new JSDOM(html, { url: finalUrl });
      const defuddled = await Defuddle(dom.window.document, finalUrl, {
        useAsync: false,
        markdown: false,
        includeReplies: false,
      });
      const analyzed = analyzeContentHtml(defuddled.content ?? '', finalUrl);
      if (analyzed.text.length >= text.length) {
        text = analyzed.text;
        images = analyzed.images;
        title = cleanOptional(defuddled.title) ?? title ?? inspection.metaTitle;
        siteName =
          siteName ?? inspection.metaSiteName ?? cleanOptional(defuddled.site);
        author =
          author ?? inspection.metaAuthor ?? cleanOptional(defuddled.author);
        publishedAt =
          publishedAt ??
          inspection.metaPublishedAt ??
          parsePublishedAt(defuddled.published);
      }
    } catch {
      // Keep whatever Readability produced; failures are classified below.
    }
  }

  title = title ?? inspection.metaTitle ?? inspection.titleTag;
  siteName = siteName ?? hostnameOf(finalUrl);
  author = author ?? null;
  publishedAt = publishedAt ?? null;

  if (text.length < MIN_EXTRACTED_TEXT_CHARS) {
    return failed(classifyFailure(inspection));
  }
  if (text.length < MIN_READABILITY_TEXT_CHARS && looksLikeWall(inspection)) {
    return failed(classifyFailure(inspection));
  }

  return {
    status: 'ok',
    failureCode: null,
    title,
    siteName,
    author,
    publishedAt,
    text,
    images,
  };
}

async function extractPdf(
  body: Buffer,
  finalUrl: string,
): Promise<ExtractedLinkContent> {
  try {
    const unpdf = loadUnpdf();
    const doc = await unpdf.getDocumentProxy(new Uint8Array(body));
    try {
      if (doc.numPages <= 0) return failed('empty');
      const pageCount = Math.min(doc.numPages, MAX_PDF_PAGES);
      const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
      const extracted = await unpdf.extractText(doc, {
        pages,
        mergePages: true,
      });
      const rawText = Array.isArray(extracted.text)
        ? extracted.text.join('\n\n')
        : extracted.text;
      const text = normalizeLinkText(rawText ?? '');
      let title: string | null = null;
      let author: string | null = null;
      try {
        const metadata = await doc.getMetadata();
        const info = metadata.info as Record<string, unknown>;
        title = cleanOptional(
          typeof info.Title === 'string' ? info.Title : null,
        );
        author = cleanOptional(
          typeof info.Author === 'string' ? info.Author : null,
        );
      } catch {
        // PDF metadata is optional.
      }
      if (text.length < MIN_EXTRACTED_TEXT_CHARS) {
        return failed('empty');
      }
      return {
        status: 'ok',
        failureCode: null,
        title,
        siteName: hostnameOf(finalUrl),
        author,
        publishedAt: null,
        text,
        images: [],
      };
    } finally {
      const cleanup = (doc as { cleanup?: () => Promise<void> | void }).cleanup;
      if (typeof cleanup === 'function') {
        await Promise.resolve(cleanup.call(doc)).catch(() => undefined);
      }
    }
  } catch {
    return failed('extraction_failed');
  }
}

function extractPlainText(
  body: Buffer,
  finalUrl: string,
): ExtractedLinkContent {
  const text = normalizeLinkText(body.toString('utf8'));
  if (text.length < MIN_EXTRACTED_TEXT_CHARS) return failed('empty');
  return {
    status: 'ok',
    failureCode: null,
    title: null,
    siteName: hostnameOf(finalUrl),
    author: null,
    publishedAt: null,
    text,
    images: [],
  };
}

export async function extractLinkContent(input: {
  body: Buffer;
  contentType: string | null;
  finalUrl: string;
}): Promise<ExtractedLinkContent> {
  const { body, contentType, finalUrl } = input;
  const mediaType = (contentType ?? '').split(';')[0].trim().toLowerCase();
  const looksLikeHtml = /^\s*<(?:!doctype\s+html|html|head|body)\b/i.test(
    body.toString('utf8', 0, Math.min(body.length, 256)),
  );
  const isPdf =
    mediaType === 'application/pdf' ||
    body.toString('latin1', 0, 5) === '%PDF-';

  if (isPdf) return extractPdf(body, finalUrl);
  if (
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml' ||
    ((mediaType === '' || mediaType === 'application/octet-stream') &&
      looksLikeHtml)
  ) {
    return extractHtml(body.toString('utf8'), finalUrl);
  }
  if (mediaType === 'text/plain') {
    return extractPlainText(body, finalUrl);
  }
  return failed('unsupported_content');
}
