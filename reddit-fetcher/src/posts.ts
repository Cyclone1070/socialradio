import { JSDOM } from 'jsdom';
import type { RedditPostData, RedditPostKind } from './types';
import { postRemovalReason } from './post-gate';

const REDDIT_ORIGIN = 'https://www.reddit.com';
const GALLERY_ROOT_SELECTOR =
  'shreddit-gallery, shreddit-gallery-carousel, gallery-carousel, [data-testid="gallery-carousel"]';
const MEDIA_CONTAINER_SELECTOR =
  '[slot="post-media-container"], [data-testid="post-media-container"], [data-testid="post-media"]';
const VIDEO_PLAYER_SELECTOR =
  'shreddit-player, shreddit-player-2, shreddit-video-player, video';
const VIDEO_HOSTS = [
  'v.redd.it',
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'redgifs.com',
  'streamable.com',
  'twitch.tv',
];
const REDDIT_THREAD_HOSTS = new Set([
  'reddit.com',
  'www.reddit.com',
  'old.reddit.com',
  'new.reddit.com',
  'sh.reddit.com',
  'm.reddit.com',
  'np.reddit.com',
]);
const IMAGE_EXTENSION_RE = /\.(?:jpe?g|png|gif|webp|avif)$/i;

function resolveHttpUrl(
  raw: string | null | undefined,
  base: string = REDDIT_ORIGIN,
): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

function parseUrl(raw: string | null): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function hostMatches(host: string, roots: readonly string[]): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, '');
  return roots.some(
    (root) => normalized === root || normalized.endsWith(`.${root}`),
  );
}

function isVideoHost(raw: string | null): boolean {
  const url = parseUrl(raw);
  return url !== null && hostMatches(url.hostname, VIDEO_HOSTS);
}

function isVideoDomain(domain: string): boolean {
  return domain.length > 0 && hostMatches(domain, VIDEO_HOSTS);
}

function isRedditThreadTarget(raw: string | null): boolean {
  const url = parseUrl(raw);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'redd.it') {
    return /^\/[a-z0-9]+\/?$/i.test(url.pathname);
  }
  if (!REDDIT_THREAD_HOSTS.has(host)) return false;
  return /^\/(?:r\/[^/]+\/)?comments\/[^/]+(?:\/|$)/i.test(url.pathname);
}

function isImageTarget(raw: string | null): boolean {
  const url = parseUrl(raw);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'i.redd.it' || host === 'preview.redd.it') return true;
  return IMAGE_EXTENSION_RE.test(url.pathname);
}

function isOriginalRedditImage(raw: string): boolean {
  return parseUrl(raw)?.hostname.toLowerCase() === 'i.redd.it';
}

function bestSrcsetUrl(srcset: string | null, base: string): string | null {
  if (!srcset) return null;
  let best: string | null = null;
  let bestScore = -1;
  for (const entry of srcset.split(',')) {
    const [urlPart, descriptor] = entry.trim().split(/\s+/);
    if (!urlPart) continue;
    const resolved = resolveHttpUrl(urlPart, base);
    if (!resolved) continue;
    const score = Number.parseFloat(descriptor ?? '1') || 1;
    if (score >= bestScore) {
      best = resolved;
      bestScore = score;
    }
  }
  return best;
}

function isContentImage(img: Element): boolean {
  if (img.getAttribute('aria-hidden') === 'true') return false;
  const className = (img.getAttribute('class') ?? '').toLowerCase();
  if (/(?:^|\s)(?:avatar|icon|emoji|snoo|thumbnail)(?:\s|$)/.test(className)) {
    return false;
  }
  if (
    img.closest(
      'header, [slot="post-header"], shreddit-post-header, [data-testid="post-header"], shreddit-comment, [slot="text-body"], [slot="post-removed-banner"]',
    )
  ) {
    return false;
  }
  const width = Number(img.getAttribute('width') ?? 0);
  const height = Number(img.getAttribute('height') ?? 0);
  if (width > 0 && width < 64) return false;
  if (height > 0 && height < 64) return false;
  return true;
}

function collectNodeImageUrls(node: Element, base: string): string[] {
  const candidates: string[] = [];
  const add = (url: string | null): void => {
    if (url && !candidates.includes(url)) candidates.push(url);
  };
  const images = node.matches('img')
    ? [node]
    : [...node.querySelectorAll('img')];
  for (const img of images) {
    if (!isContentImage(img)) continue;
    add(bestSrcsetUrl(img.getAttribute('srcset'), base));
    add(resolveHttpUrl(img.getAttribute('src'), base));
  }
  const sources = node.matches('source')
    ? [node]
    : [...node.querySelectorAll('source')];
  for (const source of sources) {
    add(bestSrcsetUrl(source.getAttribute('srcset'), base));
  }
  const anchors = node.matches('a[href]')
    ? [node]
    : [...node.querySelectorAll('a[href]')];
  for (const anchor of anchors) {
    const href = resolveHttpUrl(anchor.getAttribute('href'), base);
    if (isImageTarget(href)) add(href);
  }
  return candidates;
}

function pickNodeImageUrl(node: Element, base: string): string | null {
  const candidates = collectNodeImageUrls(node, base);
  return candidates.find(isOriginalRedditImage) ?? candidates[0] ?? null;
}

function orderGalleryPages(nodes: Element[]): Element[] {
  return nodes
    .map((node, index) => {
      const match = /^page-(\d+)$/i.exec(node.getAttribute('slot') ?? '');
      return { node, index, page: match ? Number(match[1]) : null };
    })
    .sort((left, right) => {
      if (
        left.page !== null &&
        right.page !== null &&
        left.page !== right.page
      ) {
        return left.page - right.page;
      }
      if (left.page !== null && right.page === null) return -1;
      if (left.page === null && right.page !== null) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.node);
}

function extractGalleryImageUrls(
  post: Element,
  mediaContainer: Element | null,
): string[] {
  const searchRoot =
    post.querySelector(GALLERY_ROOT_SELECTOR) ?? mediaContainer;
  const root = searchRoot ?? post;
  let pageNodes = [...root.querySelectorAll('[slot^="page-"]')];
  if (pageNodes.length === 0) {
    pageNodes = [...post.querySelectorAll('[slot^="page-"]')];
  }
  const fromPages = orderGalleryPages(pageNodes)
    .map((node) => pickNodeImageUrl(node, REDDIT_ORIGIN))
    .filter((url): url is string => url !== null);
  if (fromPages.length > 0) return fromPages;

  const groupNodes = [...root.querySelectorAll('li, figure')];
  const urls: string[] = [];
  if (groupNodes.length > 0) {
    for (const group of groupNodes) {
      const url = pickNodeImageUrl(group, REDDIT_ORIGIN);
      if (url) urls.push(url);
    }
    if (urls.length > 0) return urls;
  }
  const images = [...root.querySelectorAll('img')];
  for (const image of images) {
    if (!isContentImage(image)) continue;
    const url = pickNodeImageUrl(image, REDDIT_ORIGIN);
    if (url) urls.push(url);
  }
  return urls;
}

function extractImageUrls(
  post: Element,
  mediaContainer: Element | null,
  contentHref: string | null,
): string[] {
  const candidates: string[] = [];
  const add = (url: string | null): void => {
    if (url && !candidates.includes(url)) candidates.push(url);
  };
  if (contentHref !== null && isImageTarget(contentHref)) add(contentHref);
  for (const url of collectNodeImageUrls(
    mediaContainer ?? post,
    REDDIT_ORIGIN,
  )) {
    add(url);
  }
  const preferred = candidates.find(isOriginalRedditImage) ?? candidates[0];
  return preferred ? [preferred] : [];
}

function readPostUrl(element: Element): string | null {
  const fromAttribute = resolveHttpUrl(
    element.getAttribute('permalink') || element.getAttribute('data-permalink'),
  );
  if (fromAttribute) return fromAttribute;
  const anchor = element.querySelector(
    'a[slot="full-post-link"][href], a[data-click-id="body"][href]',
  );
  const fromAnchor = resolveHttpUrl(anchor?.getAttribute('href') ?? null);
  return fromAnchor && isRedditThreadTarget(fromAnchor) ? fromAnchor : null;
}

function readLinkTarget(element: Element): {
  contentHref: string | null;
  linkTarget: string | null;
} {
  const contentHref = resolveHttpUrl(element.getAttribute('content-href'));
  const outbound = element.querySelector(
    'a[data-testid="outbound-link"][href], a[data-testid="outbound-link"]',
  );
  const outboundHref = resolveHttpUrl(outbound?.getAttribute('href') ?? null);
  return { contentHref, linkTarget: contentHref ?? outboundHref };
}

function classifyPostKind(
  post: Element,
  postType: string,
  domain: string,
  linkTarget: string | null,
  url: string | null,
  gallery: boolean,
  hasContentImage: boolean,
): RedditPostKind {
  const declared = postType.trim().toLowerCase();
  if (declared) {
    switch (declared) {
      case 'text':
      case 'self':
        return 'text';
      case 'image':
        return 'image';
      case 'gallery':
        return 'gallery';
      case 'video':
        return 'video';
      case 'crosspost':
        return 'reddit_link';
      case 'link':
        if (isRedditThreadTarget(linkTarget)) return 'reddit_link';
        if (isVideoHost(linkTarget) || isVideoDomain(domain)) return 'video';
        return 'link';
      default:
        return 'unknown';
    }
  }

  const videoSignal =
    post.querySelector(VIDEO_PLAYER_SELECTOR) !== null ||
    isVideoDomain(domain) ||
    isVideoHost(linkTarget);
  if (gallery) return 'gallery';
  if (videoSignal) return 'video';
  if (isRedditThreadTarget(linkTarget)) return 'reddit_link';
  if (
    domain === 'i.redd.it' ||
    domain === 'preview.redd.it' ||
    isImageTarget(linkTarget)
  ) {
    return 'image';
  }
  if (domain.startsWith('self.')) return 'text';
  if (linkTarget !== null && linkTarget !== url) return 'link';
  if (hasContentImage) return 'image';
  if (linkTarget !== null) return 'link';
  return 'unknown';
}

/**
 * Parses the rendered subreddit feed. Post data lives in `shreddit-post`
 * attributes, so no `.json` endpoint is involved.
 */
export function parseTopPosts(html: string): RedditPostData[] {
  const document = new JSDOM(html).window.document;

  return [...document.querySelectorAll('shreddit-post')]
    .map((element): RedditPostData | null => {
      const created = element.getAttribute('created-timestamp') || '';
      const body = element.querySelector('[slot="text-body"]');
      const paragraphs = body
        ? [...body.querySelectorAll('p, li')]
            .map((node) => (node.textContent ?? '').trim())
            .filter(Boolean)
        : [];
      const selftext =
        paragraphs.length > 0
          ? paragraphs.join(' ')
          : (body?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const author = element.getAttribute('author') || '';
      const title = element.getAttribute('post-title') || '';
      const banner = element.querySelector('[slot="post-removed-banner"]');
      const removedBanner = banner
        ? (banner.textContent ?? '').replace(/\s+/g, ' ').trim() || 'present'
        : '';
      if (
        postRemovalReason({
          title,
          selftext,
          removedBanner,
        })
      ) {
        return null;
      }
      const url = readPostUrl(element);
      const postType = element.getAttribute('post-type') ?? '';
      const domain = (element.getAttribute('domain') ?? '')
        .trim()
        .toLowerCase();
      const { contentHref, linkTarget } = readLinkTarget(element);
      const mediaContainer = element.querySelector(MEDIA_CONTAINER_SELECTOR);
      const gallery = element.querySelector(GALLERY_ROOT_SELECTOR) !== null;
      const imageScope = mediaContainer ?? element;
      const hasContentImage =
        [...imageScope.querySelectorAll('img')].some(isContentImage) ||
        (contentHref !== null && isImageTarget(contentHref));
      const kind = classifyPostKind(
        element,
        postType,
        domain,
        linkTarget,
        url,
        gallery,
        hasContentImage,
      );
      const linkUrl =
        kind === 'link' || kind === 'reddit_link' ? linkTarget : null;
      const imageUrls =
        kind === 'gallery'
          ? extractGalleryImageUrls(element, mediaContainer)
          : kind === 'image'
            ? extractImageUrls(element, mediaContainer, contentHref)
            : [];
      return {
        id: (element.getAttribute('id') || '').replace(/^t3_/, ''),
        title,
        selftext,
        author,
        score: Number(element.getAttribute('score')) || 0,
        created_utc: Math.floor(Date.parse(created) / 1000) || 0,
        url,
        kind,
        link_url: linkUrl,
        image_urls: imageUrls,
      };
    })
    .filter(
      (post): post is RedditPostData =>
        post !== null && post.id.length > 0 && post.title.length > 0,
    );
}
