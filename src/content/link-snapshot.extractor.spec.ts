import {
  MAX_LINK_TEXT_CHARS,
  MIN_READABILITY_TEXT_CHARS,
  extractLinkContent,
  normalizeLinkText,
  truncateLinkText,
} from './link-snapshot.extractor';

function articleHtml(body: string, head = ''): string {
  return `<!doctype html><html><head><title>Readable Title</title>${head}</head><body>${body}</body></html>`;
}

const LONG_ARTICLE =
  'The bridge reopened after months of repairs and residents gathered to watch the first crossing. '.repeat(
    6,
  ) +
  'Officials said the new span would cut commute times and improve safety for cyclists and pedestrians. '.repeat(
    6,
  );

function buildPdf(text: string): Buffer {
  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
  );
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  objects.push(
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream\nendobj\n`,
  );
  objects.push(
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  );
  objects.push(
    '6 0 obj\n<< /Title (Bridge Report) /Author (Ada Lovelace) >>\nendobj\n',
  );
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(body));
    body += object;
  }
  const xrefOffset = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

describe('normalizeLinkText and truncateLinkText', () => {
  it('caps snapshot text at 20,000 characters by default', () => {
    expect(MAX_LINK_TEXT_CHARS).toBe(20_000);
  });

  it('normalises whitespace and paragraph breaks', () => {
    expect(
      normalizeLinkText('  Hello   world \r\n\r\n\r\n  Second\tline  '),
    ).toBe('Hello world\n\nSecond line');
  });

  it('truncates at a paragraph boundary when one is available', () => {
    const paragraphA = 'a'.repeat(100);
    const paragraphB = 'b'.repeat(100);
    const paragraphC = 'c'.repeat(100);
    const text = `${paragraphA}\n\n${paragraphB}\n\n${paragraphC}`;

    expect(truncateLinkText(text, 150)).toEqual({
      text: paragraphA,
      truncated: true,
    });
    expect(truncateLinkText(text, 250)).toEqual({
      text: `${paragraphA}\n\n${paragraphB}`,
      truncated: true,
    });
    expect(truncateLinkText(text, 1000)).toEqual({
      text,
      truncated: false,
    });
  });

  it('falls back to a word or hard boundary when no late paragraph boundary exists', () => {
    const noBreak = 'x'.repeat(300);
    expect(truncateLinkText(noBreak, 200)).toEqual({
      text: 'x'.repeat(200),
      truncated: true,
    });
    const words = 'word '.repeat(80).trim();
    const truncated = truncateLinkText(words, 200);
    expect(truncated.truncated).toBe(true);
    expect(truncated.text.length).toBeLessThanOrEqual(200);
    expect(truncated.text.endsWith('word')).toBe(true);
  });
});

describe('extractLinkContent', () => {
  it('extracts readable HTML text, metadata and body images without boilerplate or scripts', async () => {
    const html = articleHtml(
      `<header>Site nav junk</header>
       <nav>Home About Contact</nav>
       <article>
         <h1>Readable Title</h1>
         <p>${LONG_ARTICLE}</p>
         <figure>
           <img src="/img/photo.jpg" alt="Photo alt" width="800" height="600">
           <figcaption>Photo caption</figcaption>
         </figure>
         <p>${LONG_ARTICLE}</p>
         <img src="https://cdn.example.com/extra.png" alt="Extra">
         <img src="https://cdn.example.com/pixel.gif" width="1" height="1" alt="pixel">
       </article>
       <div class="comments">comment spam text that should not appear</div>
       <footer>Copyright footer</footer>
       <script>window.secret = 'do not leak';</script>
       <div style="display:none">hidden text</div>`,
      `<meta property="og:site_name" content="Example News">
       <meta name="author" content="Ada Lovelace">
       <meta property="article:published_time" content="2026-12-16T10:00:00.000Z">`,
    );

    const result = await extractLinkContent({
      body: Buffer.from(html),
      contentType: 'text/html; charset=utf-8',
      finalUrl: 'https://example.com/story',
    });

    expect(result.status).toBe('ok');
    expect(result.failureCode).toBeNull();
    expect(result.title).toBe('Readable Title');
    expect(result.siteName).toBe('Example News');
    expect(result.author).toBe('Ada Lovelace');
    expect(result.publishedAt).toBe('2026-12-16T10:00:00.000Z');
    expect(result.text).toContain('The bridge reopened');
    expect(result.text).not.toContain('Site nav junk');
    expect(result.text).not.toContain('comment spam');
    expect(result.text).not.toContain('Copyright footer');
    expect(result.text).not.toContain('window.secret');
    expect(result.text).not.toContain('hidden text');
    expect(result.images).toEqual([
      {
        url: 'https://example.com/img/photo.jpg',
        caption: 'Photo caption',
      },
      {
        url: 'https://cdn.example.com/extra.png',
        caption: 'Extra',
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('<article');
    expect(JSON.stringify(result)).not.toContain('<script');
  });

  it('falls back to defuddle/node when Readability returns too little text', async () => {
    const shortText =
      'This short dispatch describes the harbor reopening after the storm passed. '.repeat(
        3,
      );
    const html = `<html><head><title>Short Note</title>
      <script type="application/ld+json">{"@type":"Article","headline":"Short Note","author":{"@type":"Person","name":"Schema Author"},"publisher":{"@type":"Organization","name":"Schema Site"},"datePublished":"2026-12-01T08:00:00Z"}</script>
      </head><body><article><h1>Short Note</h1><p>${shortText}</p></article></body></html>`;

    const result = await extractLinkContent({
      body: Buffer.from(html),
      contentType: 'text/html',
      finalUrl: 'https://example.com/short',
    });

    expect(result.status).toBe('ok');
    expect(result.title).toBe('Short Note');
    expect(result.text).toContain('harbor reopening');
    expect(result.text!.length).toBeGreaterThanOrEqual(
      MIN_READABILITY_TEXT_CHARS / 4,
    );
    expect(result.author).toBe('Schema Author');
    expect(result.siteName).toBe('Schema Site');
    expect(result.publishedAt).toBe('2026-12-01T08:00:00.000Z');
  });

  it('keeps at most five body images with captions', async () => {
    const imgs = Array.from(
      { length: 7 },
      (_, index) => `<img src="/img/${index}.jpg" alt="Caption ${index}">`,
    ).join('');
    const html = articleHtml(
      `<article><p>${LONG_ARTICLE}</p><p>${LONG_ARTICLE}</p>${imgs}</article>`,
    );

    const result = await extractLinkContent({
      body: Buffer.from(html),
      contentType: 'text/html',
      finalUrl: 'https://example.com/gallery',
    });

    expect(result.status).toBe('ok');
    expect(result.images).toEqual([
      { url: 'https://example.com/img/0.jpg', caption: 'Caption 0' },
      { url: 'https://example.com/img/1.jpg', caption: 'Caption 1' },
      { url: 'https://example.com/img/2.jpg', caption: 'Caption 2' },
      { url: 'https://example.com/img/3.jpg', caption: 'Caption 3' },
      { url: 'https://example.com/img/4.jpg', caption: 'Caption 4' },
    ]);
  });

  it('reports auth walls, JS-only shells and empty pages as failures', async () => {
    const authWall = await extractLinkContent({
      body: Buffer.from(
        '<html><head><title>Sign in</title></head><body><main><h1>Sign in to continue</h1><p>Log in to read this story. Access denied for anonymous readers.</p></main></body></html>',
      ),
      contentType: 'text/html',
      finalUrl: 'https://example.com/private',
    });
    expect(authWall).toMatchObject({
      status: 'failed',
      failureCode: 'auth_wall',
      text: null,
      images: [],
    });

    const jsOnly = await extractLinkContent({
      body: Buffer.from(
        '<html><head><title>App</title></head><body><div id="root"></div><noscript>Enable JavaScript to view this content.</noscript><script>window.__APP__ = {};</script></body></html>',
      ),
      contentType: 'text/html',
      finalUrl: 'https://example.com/app',
    });
    expect(jsOnly).toMatchObject({
      status: 'failed',
      failureCode: 'js_only',
      text: null,
      images: [],
    });

    const empty = await extractLinkContent({
      body: Buffer.from(
        '<html><head><title></title></head><body></body></html>',
      ),
      contentType: 'text/html',
      finalUrl: 'https://example.com/empty',
    });
    expect(empty).toMatchObject({
      status: 'failed',
      failureCode: 'empty',
      text: null,
      images: [],
    });
  });

  it('normalises plain text responses', async () => {
    const result = await extractLinkContent({
      body: Buffer.from(
        '  First   paragraph\r\n\r\n\r\nSecond\tparagraph with enough words to be useful.  ',
      ),
      contentType: 'text/plain; charset=utf-8',
      finalUrl: 'https://example.com/notes.txt',
    });

    expect(result).toEqual({
      status: 'ok',
      failureCode: null,
      title: null,
      siteName: 'example.com',
      author: null,
      publishedAt: null,
      text: 'First paragraph\n\nSecond paragraph with enough words to be useful.',
      images: [],
    });
  });

  it('extracts bounded PDF text with unpdf, including metadata title/author', async () => {
    const pdf = buildPdf(
      'Hello PDF world, this document contains enough text to be useful.',
    );
    const result = await extractLinkContent({
      body: pdf,
      contentType: 'application/pdf',
      finalUrl: 'https://example.com/file.pdf',
    });

    expect(result.status).toBe('ok');
    expect(result.text).toContain('Hello PDF world');
    expect(result.title).toBe('Bridge Report');
    expect(result.author).toBe('Ada Lovelace');
    expect(result.siteName).toBe('example.com');
    expect(result.images).toEqual([]);
  });

  it('reports unsupported content types and malformed PDFs as failures', async () => {
    const unsupported = await extractLinkContent({
      body: Buffer.from('{"hello":"world"}'),
      contentType: 'application/json',
      finalUrl: 'https://example.com/data.json',
    });
    expect(unsupported).toMatchObject({
      status: 'failed',
      failureCode: 'unsupported_content',
    });

    const badPdf = await extractLinkContent({
      body: Buffer.from('%PDF-1.4 this is not a real pdf'),
      contentType: 'application/pdf',
      finalUrl: 'https://example.com/bad.pdf',
    });
    expect(badPdf).toMatchObject({
      status: 'failed',
      failureCode: 'extraction_failed',
    });
  });
});
