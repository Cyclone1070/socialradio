import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OCR_MAX_TEXT_CHARS,
  OCR_MIN_MEAN_CONFIDENCE,
  normalizeOcrText,
  parseTesseractTsv,
  recognizeImageText,
  truncateOcrText,
} from './ocr';

jest.setTimeout(30_000); // real tesseract can exceed Jest's 5 s default on CI

const FIXTURES = join(__dirname, '__fixtures__', 'ocr');
const TESSDATA = join(FIXTURES, 'tessdata');
const HEADLINE =
  'city council approves new light rail line after late night budget vote construction is expected to begin next spring along the waterfront corridor';
const OTHER_HEADLINE =
  'museum announces summer exhibit featuring local photographers and archival maps the gallery opens on friday with free entry for students and residents';

function fixture(name: string): Buffer {
  return readFileSync(join(FIXTURES, name));
}

function recognize(name: string) {
  return recognizeImageText(fixture(name), {
    tessdataDir: TESSDATA,
    timeoutMs: 15_000,
  });
}

function tsv(rows: Array<[level: number, conf: number, text: string]>): string {
  const header =
    'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
  const lines = rows.map(
    ([level, conf, text], index) =>
      `${level}\t1\t1\t1\t1\t${index + 1}\t0\t0\t10\t10\t${conf}\t${text}`,
  );
  return [header, ...lines].join('\n');
}

describe('normalizeOcrText', () => {
  it('lowercases, compatibility-normalizes, removes punctuation and collapses whitespace', () => {
    expect(
      normalizeOcrText("  The CITY's “Light-Rail”\nLINE — Vol. 42!  "),
    ).toBe('the city s light rail line vol 42');
    expect(normalizeOcrText('ﬁnance\u00a0Café')).toBe('finance café');
    expect(normalizeOcrText(' ... --- ')).toBe('');
  });

  it('caps normalized text at a word boundary', () => {
    expect(truncateOcrText('alpha beta gamma delta', 12)).toBe('alpha beta');
    expect(truncateOcrText('alpha beta gamma delta', 16)).toBe(
      'alpha beta gamma',
    );
    expect(truncateOcrText('alphabetagamma', 8)).toBe('alphabet');
    expect(truncateOcrText('alpha beta', 0)).toBe('');
  });
});

describe('parseTesseractTsv', () => {
  it('keeps confident alphanumeric words and computes character-weighted confidence', () => {
    const parsed = parseTesseractTsv(
      tsv([
        [4, 96, 'ignored'],
        [5, 90, 'Harbor'],
        [5, 60, '.'],
        [5, 70, 'bridge!'],
        [5, 0, '   '],
      ]),
    );
    expect(parsed).toEqual({
      text: 'harbor bridge',
      confidence: 0.8,
    });
  });

  it('returns null when the engine emits no usable alphanumeric words', () => {
    expect(parseTesseractTsv(tsv([[5, 95, ' ']]))).toBeNull();
    expect(parseTesseractTsv(tsv([[5, 95, '--- ...']]))).toBeNull();
    expect(parseTesseractTsv('')).toBeNull();
    expect(parseTesseractTsv('not a tsv')).toBeNull();
  });

  it('rejects output below the calibrated confidence floor', () => {
    const justBelow = parseTesseractTsv(
      tsv([
        [5, 59, 'harbor'],
        [5, 60, 'bridge'],
      ]),
    );
    expect(justBelow).toBeNull();
    const atFloor = parseTesseractTsv(
      tsv([
        [5, 60, 'harbor'],
        [5, 60, 'bridge'],
      ]),
    );
    expect(atFloor?.confidence).toBe(OCR_MIN_MEAN_CONFIDENCE);
    expect(atFloor?.text).toBe('harbor bridge');
  });

  it('caps text length at a word boundary without changing confidence to NaN', () => {
    const parsed = parseTesseractTsv(
      tsv([
        [5, 95, 'alpha'],
        [5, 95, 'beta'],
        [5, 95, 'gamma'],
      ]),
      { maxTextChars: 11 },
    );
    expect(parsed).toEqual({ text: 'alpha beta', confidence: 0.95 });
  });

  it('uses the default text cap', () => {
    const words = Array.from({ length: 600 }, () => 'word');
    const parsed = parseTesseractTsv(tsv(words.map((word) => [5, 95, word])));
    expect(parsed?.text.length).toBeLessThanOrEqual(OCR_MAX_TEXT_CHARS);
    expect(parsed?.text.split(' ').every((token) => token === 'word')).toBe(
      true,
    );
  });
});

describe('recognizeImageText with the installed tesseract engine', () => {
  it('extracts the real rendered headline and confidence from a PNG screenshot', async () => {
    const result = await recognize('headline-light.png');
    expect(result).not.toBeNull();
    expect(result?.text).toBe(HEADLINE);
    expect(result?.confidence).toBeGreaterThanOrEqual(0.9);
    expect(result?.confidence).toBeLessThanOrEqual(1);
  });

  it('extracts matching normalized text from a differently rendered, cropped dark JPEG', async () => {
    const light = await recognize('headline-light.png');
    const dark = await recognize('headline-dark-cropped.jpg');
    expect(dark).not.toBeNull();
    expect(light?.text).toBe(HEADLINE);
    expect(dark?.text).toBe(HEADLINE);
    expect(dark?.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it('extracts different text from an unrelated rendered screenshot', async () => {
    const other = await recognize('other-headline.png');
    expect(other?.text).toBe(OTHER_HEADLINE);
    expect(other?.text).not.toBe(HEADLINE);
  });

  it('stores short confident text, leaving the minimum length to grouping', async () => {
    const result = await recognize('short-generic.png');
    expect(result?.text).toBe('breaking news');
    expect(result?.confidence).toBeGreaterThan(0.8);
  });

  it('returns null for blank and random-noise images', async () => {
    await expect(recognize('blank.png')).resolves.toBeNull();
    await expect(recognize('noise.png')).resolves.toBeNull();
  });

  it('returns null for real degraded OCR whose mean confidence is below the floor', async () => {
    await expect(recognize('degraded-low-confidence.png')).resolves.toBeNull();
  });

  it('returns null without throwing for unsupported or corrupt bytes', async () => {
    await expect(
      recognizeImageText(Buffer.from('not an image'), {
        tessdataDir: TESSDATA,
      }),
    ).resolves.toBeNull();
    const uncropped = Buffer.from(fixture('headline-light.png'));
    uncropped.fill(0, 40);
    await expect(
      recognizeImageText(uncropped, { tessdataDir: TESSDATA }),
    ).resolves.toBeNull();
    await expect(
      recognizeImageText(fixture('../perceptual-hash/unsupported.webp'), {
        tessdataDir: TESSDATA,
      }),
    ).resolves.toBeNull();
  });

  it('returns null before spawning for images above the pixel cap', async () => {
    const oversized = Buffer.alloc(24);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(
      oversized,
      0,
    );
    oversized.writeUInt32BE(50_000, 16);
    oversized.writeUInt32BE(50_000, 20);
    await expect(
      recognizeImageText(oversized, { tessdataDir: TESSDATA, timeoutMs: 50 }),
    ).resolves.toBeNull();
  });

  it('never throws when the OCR binary is missing', async () => {
    await expect(
      recognizeImageText(fixture('headline-light.png'), {
        tesseractPath: join(FIXTURES, 'missing-tesseract-binary'),
        tessdataDir: TESSDATA,
      }),
    ).resolves.toBeNull();
  });

  it('kills an OCR process that exceeds the timeout and returns null', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ocr-timeout-'));
    const script = join(dir, 'slow-tesseract.sh');
    writeFileSync(script, '#!/bin/sh\nsleep 5\n');
    chmodSync(script, 0o755);
    try {
      await expect(
        recognizeImageText(fixture('headline-light.png'), {
          tesseractPath: script,
          tessdataDir: TESSDATA,
          timeoutMs: 50,
        }),
      ).resolves.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
