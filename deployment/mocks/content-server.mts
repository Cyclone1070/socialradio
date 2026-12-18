/**
 * Tier 1 mock for RSS feeds, link targets and media bytes.
 *
 * The app reaches RSS feeds and captured links/images through its real safe
 * HTTP client. In compose this service lives on the public-unicast mock
 * network (see deployment/tests/docker-compose.test.yml) so the client's
 * address checks pass without any production relaxation.
 *
 * Routes:
 *   GET /health                 liveness
 *   GET /feeds                  JSON index of deterministic feed URLs
 *   GET /feeds/<name>.xml       deterministic RSS 2.0 feed
 *   GET /articles/<slug>        deterministic HTML article for link capture
 *   GET /images/<name>.png      deterministic PNG for media capture
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

const PORT = Number(process.env.RSS_MOCK_PORT ?? 4013);

interface Article {
  slug: string;
  title: string;
  summary: string;
  paragraphs: readonly string[];
  author: string;
  image: string;
  imageCaption: string;
}

interface Feed {
  title: string;
  description: string;
  articles: readonly { slug: string; hoursAgo: number }[];
}

const ARTICLES: readonly Article[] = [
  {
    slug: 'bridge-repair-schedule',
    title: 'City council approves overnight bridge repair schedule',
    summary:
      'The council approved a six-week overnight repair programme for the river bridge, with one lane kept open for buses and emergency vehicles.',
    paragraphs: [
      'The city council voted on Tuesday evening to approve a six-week overnight repair programme for the river bridge. Work will start next Monday and run from ten at night until five in the morning, with one lane kept open for buses and emergency vehicles.',
      'Engineers told the council that the bridge deck has been patched repeatedly over the past decade and that a full resurfacing is now cheaper than another series of temporary fixes. The project will replace expansion joints, repaint the railings and install new lighting along both footpaths.',
      'Local businesses near the northern approach said they supported the plan but asked for clear signage so delivery drivers do not lose time looking for the detour. The transport committee said signs would be placed at every junction and that the bus lane would remain open throughout the work.',
      'Residents can expect some noise during the first week while the old surface is removed. The council said it would publish a weekly progress note and that the bridge should reopen fully before the summer festival.',
    ],
    author: 'Tier 1 News Wire',
    image: 'city-bridge.png',
    imageCaption:
      'The river bridge will be resurfaced overnight for six weeks.',
  },
  {
    slug: 'harbour-ferry-resumes',
    title: 'Harbour ferry service resumes after week of storm delays',
    summary:
      'Ferries returned to the harbour timetable on Wednesday morning after a week of storm delays that left commuters on replacement buses.',
    paragraphs: [
      'The harbour ferry service returned to its normal timetable on Wednesday morning after a week of storm delays. The first morning crossing left the terminal at six forty and arrived twelve minutes later, with commuters saying the replacement buses had added nearly an hour to their journeys.',
      'Operators said the storm had pushed debris against the eastern pier and damaged a mooring bollard, which took several days to inspect and repair. Two smaller vessels were kept in service during the worst weather, but the main ferry was tied up while divers checked the hull and propeller.',
      'The harbour authority said it would review its severe-weather plan before the next storm season. Suggestions already raised by passengers include earlier online notices, clearer signs at the bus interchange and extra staff at the ticket hall during the morning peak.',
      'Tickets bought during the disruption remain valid for a future crossing, and the operator said refunds would be processed automatically for anyone who could not travel. Commuters were asked to allow a few extra minutes for the first sailings while the crew returns to the usual routine.',
    ],
    author: 'Tier 1 News Wire',
    image: 'harbour-ferry.png',
    imageCaption: 'The first ferry left the terminal early on Wednesday.',
  },
  {
    slug: 'weekend-vaccination-clinics',
    title: 'Regional hospitals open weekend vaccination clinics',
    summary:
      'Three regional hospitals will run walk-in vaccination clinics on Saturday and Sunday, with free buses from the main shopping streets.',
    paragraphs: [
      'Three regional hospitals will open walk-in vaccination clinics this Saturday and Sunday from nine in the morning until four in the afternoon. The clinics are aimed at people who could not attend during the working week, especially older residents and parents with young children.',
      'Health managers said the hospitals have enough stock for about two thousand doses across the weekend and that no appointment is needed. Staff will also be able to answer questions about the seasonal programme and update records for people who were vaccinated elsewhere.',
      'A free shuttle bus will run every twenty minutes from the main shopping streets to each hospital site. The service is wheelchair accessible, and volunteers will be on hand at the entrances to direct people to the clinic rooms on the ground floor.',
      'Hospital leaders said the weekend opening follows a successful trial in the spring and could become a regular fixture before winter. They asked anyone feeling unwell on the day to wait until they have recovered before attending the clinic.',
    ],
    author: 'Tier 1 News Wire',
    image: 'city-bridge.png',
    imageCaption: 'The weekend clinics will run in the ground-floor rooms.',
  },
  {
    slug: 'library-roof-repairs',
    title: 'Public library reopens after six months of roof repairs',
    summary:
      'The central library reopened its reading rooms on Monday after a six-month roof project that also added skylights and better insulation.',
    paragraphs: [
      'The central public library reopened its reading rooms on Monday morning after six months of roof repairs. Visitors found new skylights over the reference desks, brighter study lamps and a rearranged ground floor that keeps the children section away from the quiet reading tables.',
      'The building had been closed since the autumn after leaks were found above the local history archive. Librarians used the closure to digitise part of the newspaper collection and to move rare maps into a climate-controlled store on the second floor.',
      'Council finance officers said the project came in slightly under its original budget because the worst timber damage was confined to one corner of the roof. A small reserve has been set aside for further repairs to the stonework later in the year.',
      'Opening hours return to the usual weekday and Saturday schedule this week. The library is also looking for volunteers to help run a weekend reading group for new arrivals in the city.',
    ],
    author: 'Tier 1 Regional Wire',
    image: 'city-bridge.png',
    imageCaption: 'The reading room reopened with new skylights.',
  },
  {
    slug: 'farmers-market-extension',
    title: 'Farmers market wins approval for year-round indoor extension',
    summary:
      'The Saturday farmers market will move part of its stalls into a former warehouse so it can trade through the winter months.',
    paragraphs: [
      'The Saturday farmers market has won permission to extend into a former warehouse beside the station square, allowing traders to keep stalls open through the winter. The indoor section will hold sixty stalls, a small kitchen and a covered seating area for shoppers.',
      'Market organisers said cold weather and wet ground had cut winter attendance by nearly a third in recent years. Moving the fruit, vegetable and bakery stalls indoors should protect both traders and customers while the outdoor square continues to host plants and hot food.',
      "Nearby shopkeepers raised concerns about delivery traffic on Saturday mornings. The organisers agreed to stagger van arrivals before eight o'clock and to keep the service lane clear once the market opens to the public.",
      'The first indoor market day is planned for the middle of next month. Organisers are taking applications for a small number of winter stalls and will publish the new layout on the market noticeboard and website.',
    ],
    author: 'Tier 1 Regional Wire',
    image: 'harbour-ferry.png',
    imageCaption: 'The warehouse will host sixty stalls through the winter.',
  },
  {
    slug: 'deposit-protection-guide',
    title: 'Tenant guide: getting a disputed deposit back from a landlord',
    summary:
      'A practical guide to asking a landlord for a deposit, checking protection schemes and using the small claims route when a dispute stalls.',
    paragraphs: [
      'A tenancy deposit is the tenant money held against damage or unpaid rent at the end of a tenancy. The guide explains how to ask for it back, what records to collect and where to get free advice if a landlord stops replying. It is a general summary and not legal advice for a particular case.',
      'Start with the tenancy agreement and the check-in report. Take dated photographs of every room on the day you leave, keep the keys return receipt and send a written request for the deposit with a clear deadline. Email or a letter is better than a phone call because it leaves a written record.',
      'If the deposit was held in a protection scheme, ask the scheme for its dispute resolution service. The scheme will ask both sides for the tenancy agreement, the check-in and check-out reports and any repair invoices. A written demand that quotes the tenancy terms usually gets a faster answer.',
      'Where the deposit was never protected, the scheme rules may allow a penalty claim as well as the return of the money. Small claims is inexpensive and does not need a solicitor for a modest amount. Keep a simple timeline of dates and copies of everything you send.',
    ],
    author: 'Tier 1 Regional Wire',
    image: 'deposit-receipt.png',
    imageCaption: 'A dated receipt and a written request help a deposit claim.',
  },
];

const FEEDS: Record<string, Feed> = {
  news: {
    title: 'Tier 1 News Wire',
    description: 'Deterministic Tier 1 news feed for local end-to-end tests.',
    articles: [
      { slug: 'bridge-repair-schedule', hoursAgo: 1 },
      { slug: 'harbour-ferry-resumes', hoursAgo: 2 },
      { slug: 'weekend-vaccination-clinics', hoursAgo: 3 },
    ],
  },
  wire: {
    title: 'Tier 1 Regional Wire',
    description: 'Deterministic Tier 1 regional feed for multi-source tests.',
    articles: [
      { slug: 'library-roof-repairs', hoursAgo: 4 },
      { slug: 'farmers-market-extension', hoursAgo: 5 },
    ],
  },
};

const IMAGES: Record<string, string> = {
  'city-bridge.png':
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAbUlEQVR42u3XMQ0AIAxFQaSgAwmIwQZK8ImBMnWBcAljB256+aX2Gb42Vvhuuy8AAAAAACnAKx893QMAAAAA5ABKDAAAAGAPKDEAAACAPaDEAAAAAPaAEgMAAADYA0oMAAAAYA8oMQAAAMA3gA38cPEA5soq2gAAAABJRU5ErkJggg==',
  'harbour-ferry.png':
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAbElEQVR42u3XoQ0AIAxFQaZgOKZAMhOGFVmgqBoIlyArOPXyS+0jfG2u8N12XwAAAAAAUoBXPnq6BwAAAADIAZQYAAAAwB5QYgAAAAB7QIkBAAAA7AElBgAAALAHlBgAAADAHlBiAAAAgG8AG+lHiTxmTuv5AAAAAElFTkSuQmCC',
  'deposit-receipt.png':
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAbUlEQVR42u3XMQ0AIAxFQRQjCAUIYcUDUjBQpi4QLmHswE0vv4xew7dmC99t9wUAAAAAIAV45aOnewAAAACAHECJAQAAAOwBJQYAAACwB5QYAAAAwB5QYgAAAAB7QIkBAAAA7AElBgAAAPgGsAHEbAnwHNIauQAAAABJRU5ErkJggg==',
  'repair-log.png':
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAPXRFWHREZXNjcmlwdGlvbgBTdG9yZWQgcmVwYWlyIGxvZyBmaXh0dXJlIGZvciBjYWxsLWluIGltYWdlIGlucHV0UY9UsQAAAG1JREFUeNrt1zENACAMRUEUIwgFCGHFA1IwUKYuEC5h7MBNL7+MXsO3ZgvfbfcFAAAAACAFeOWjp3sAAAAAgBxAiQEAAADsASUGAAAAsAeUGAAAAMAeUGIAAAAAe0CJAQAAAOwBJQYAAAD4BrABxGwJ8BzSGrkAAAAASUVORK5CYII=',
};

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const escapeHtml = (value: string): string => escapeXml(value);

const articleBySlug = (slug: string): Article | undefined =>
  ARTICLES.find((article) => article.slug === slug);

const articleContent = (article: Article): string =>
  article.paragraphs.join('\n\n');

const baseUrlFor = (req: IncomingMessage): string => {
  const configured = process.env.RSS_MOCK_BASE_URL;
  if (configured && configured.trim())
    return configured.trim().replace(/\/+$/, '');
  const host = req.headers.host ?? `rss-mock:${PORT}`;
  return `http://${host}`;
};

const renderFeed = (
  feed: Feed,
  baseUrl: string,
  namespaceQuery = '',
): string => {
  const items = feed.articles.flatMap(({ slug, hoursAgo }) => {
    const article = articleBySlug(slug);
    if (!article) return [];
    // Articles are globally deduplicated by canonical link. A suite-scoped
    // namespace gives its feed fresh article rows instead of inheriting the
    // publication name stored by whichever earlier suite fetched the same mock.
    const link = `${baseUrl}/articles/${article.slug}${namespaceQuery}`;
    const published = new Date(Date.now() - hoursAgo * 3_600_000).toUTCString();
    return [
      '    <item>',
      `      <title>${escapeXml(article.title)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid isPermaLink="false">urn:tier1:${feed.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${article.slug}</guid>`,
      `      <pubDate>${escapeXml(published)}</pubDate>`,
      `      <description>${escapeXml(article.summary)}</description>`,
      `      <content:encoded><![CDATA[${articleContent(article)}]]></content:encoded>`,
      `      <author>${escapeXml(article.author)}</author>`,
      '    </item>',
    ];
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
    '  <channel>',
    `    <title>${escapeXml(feed.title)}</title>`,
    `    <link>${escapeXml(`${baseUrl}/articles`)}</link>`,
    `    <description>${escapeXml(feed.description)}</description>`,
    '    <language>en</language>',
    ...items,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
};

const renderArticle = (article: Article, baseUrl: string): string => {
  const imageUrl = `${baseUrl}/images/${article.image}`;
  const paragraphs = article.paragraphs
    .map((paragraph) => `      <p>${escapeHtml(paragraph)}</p>`)
    .join('\n');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    `  <title>${escapeHtml(article.title)}</title>`,
    `  <meta property="og:title" content="${escapeHtml(article.title)}">`,
    '  <meta property="og:site_name" content="Tier 1 News Wire">',
    `  <meta name="author" content="${escapeHtml(article.author)}">`,
    `  <meta property="article:published_time" content="${new Date(Date.now() - 2 * 3_600_000).toISOString()}">`,
    '</head>',
    '<body>',
    '  <main>',
    '    <article>',
    `      <h1>${escapeHtml(article.title)}</h1>`,
    `      <p class="byline">By ${escapeHtml(article.author)}</p>`,
    paragraphs,
    '      <figure>',
    `        <img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(article.imageCaption)}">`,
    `        <figcaption>${escapeHtml(article.imageCaption)}</figcaption>`,
    '      </figure>',
    '    </article>',
    '  </main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
};

const json = (res: ServerResponse, status: number, body: unknown): void => {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
};

const send = (
  res: ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
): void => {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length':
      typeof body === 'string' ? Buffer.byteLength(body) : body.length,
  });
  res.end(body);
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const baseUrl = baseUrlFor(req);
  process.stdout.write(`${req.method ?? 'GET'} ${url.pathname}${url.search}\n`);
  if (req.method !== 'GET') {
    return json(res, 405, { error: 'only GET is supported' });
  }

  if (path === '/health') {
    return json(res, 200, { status: 'ok', feeds: Object.keys(FEEDS) });
  }

  if (path === '/') {
    return json(res, 200, {
      feeds: Object.keys(FEEDS).map((name) => `${baseUrl}/feeds/${name}.xml`),
      articles: ARTICLES.map(
        (article) => `${baseUrl}/articles/${article.slug}`,
      ),
      images: Object.keys(IMAGES).map((name) => `${baseUrl}/images/${name}`),
    });
  }

  if (path === '/feeds') {
    return json(res, 200, {
      feeds: Object.keys(FEEDS).map((name) => ({
        name,
        title: FEEDS[name].title,
        url: `${baseUrl}/feeds/${name}.xml`,
        articles: FEEDS[name].articles.length,
      })),
    });
  }

  if (path === '/articles') {
    return json(res, 200, {
      articles: ARTICLES.map((article) => ({
        slug: article.slug,
        title: article.title,
        url: `${baseUrl}/articles/${article.slug}`,
      })),
    });
  }

  if (path.startsWith('/feeds/')) {
    const name = path.slice('/feeds/'.length).replace(/\.xml$/, '');
    const feed = FEEDS[name];
    if (!feed) return json(res, 404, { error: `unknown feed: ${name}` });
    const namespace = url.searchParams.get('ns')?.trim();
    const namespaceQuery = namespace
      ? '?ns=' + encodeURIComponent(namespace)
      : '';
    return send(
      res,
      200,
      'application/rss+xml; charset=utf-8',
      renderFeed(feed, baseUrl, namespaceQuery),
    );
  }

  if (path.startsWith('/articles/')) {
    const slug = path.slice('/articles/'.length);
    const article = articleBySlug(slug);
    if (!article) return json(res, 404, { error: `unknown article: ${slug}` });
    return send(
      res,
      200,
      'text/html; charset=utf-8',
      renderArticle(article, baseUrl),
    );
  }

  if (path.startsWith('/images/')) {
    const name = path.slice('/images/'.length);
    const encoded = IMAGES[name];
    if (!encoded) return json(res, 404, { error: `unknown image: ${name}` });
    return send(res, 200, 'image/png', Buffer.from(encoded, 'base64'));
  }

  return json(res, 404, { error: `no mock route for ${url.pathname}` });
}).listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`content mock listening on ${PORT}\n`);
});
