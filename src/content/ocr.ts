import { spawn, type ChildProcess } from 'node:child_process';
import { detectImageFormat } from './image-dimensions';

/** Local OCR limits. Stored input is capturable raster bytes, capped by area. */
export const OCR_MAX_PIXELS = 8_000_000;
export const OCR_MAX_INPUT_BYTES = 4_000_000;
export const OCR_MAX_TEXT_CHARS = 2000;
export const OCR_MAX_OUTPUT_BYTES = 512 * 1024;
export const OCR_MIN_MEAN_CONFIDENCE = 0.6;
export const OCR_DEFAULT_TIMEOUT_MS = 5_000;
export const OCR_DEFAULT_LANGUAGE = 'eng';

export interface OcrExtraction {
  /** Lowercased, punctuation-free, whitespace-collapsed text, capped at a word boundary. */
  text: string;
  /** Character-weighted mean word confidence from tesseract TSV, in [0, 1]. */
  confidence: number;
}

export interface OcrOptions {
  tesseractPath?: string;
  tessdataDir?: string;
  language?: string;
  timeoutMs?: number;
  maxTextChars?: number;
  minConfidence?: number;
}

interface OcrWord {
  tokens: string[];
  confidence: number;
  weight: number;
}

/** NFKC normalizes ligatures/widths, lowercase folds case and tokens keep letters/digits only. */
export function normalizeOcrText(raw: string): string {
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateOcrText(
  text: string,
  maxChars: number = OCR_MAX_TEXT_CHARS,
): string {
  if (!Number.isFinite(maxChars) || maxChars <= 0) return '';
  const limit = Math.floor(maxChars);
  if (text.length <= limit) return text;
  const slice = text.slice(0, limit);
  if (slice.endsWith(' ') || text.charAt(limit) === ' ') {
    return slice.trimEnd();
  }
  const lastSpace = slice.lastIndexOf(' ');
  return lastSpace > 0 ? slice.slice(0, lastSpace) : slice;
}

function clampNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}

/**
 * Parses tesseract word-level TSV. Non-word rows, punctuation-only tokens and
 * empty symbols are ignored; the mean confidence is weighted by normalized
 * word characters so one-character detections do not dominate. Output below
 * the confidence floor and output without alphanumeric words returns null.
 */
export function parseTesseractTsv(
  tsv: string,
  options: { maxTextChars?: number; minConfidence?: number } = {},
): OcrExtraction | null {
  const lines = tsv.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 2) return null;
  const header = lines[0].split('\t');
  const levelIndex = header.indexOf('level');
  const confIndex = header.indexOf('conf');
  const textIndex = header.indexOf('text');
  if (levelIndex < 0 || confIndex < 0 || textIndex < 0) return null;

  const words: OcrWord[] = [];
  for (const line of lines.slice(1)) {
    const columns = line.split('\t');
    if (columns[levelIndex] !== '5') continue;
    if (columns.length <= Math.max(confIndex, textIndex)) continue;
    const rawConfidence = Number(columns[confIndex]);
    if (!Number.isFinite(rawConfidence) || rawConfidence < 0) continue;
    const normalized = normalizeOcrText(columns[textIndex] ?? '');
    if (!normalized) continue;
    const tokens = normalized.split(' ');
    const weight = tokens.reduce((sum, token) => sum + token.length, 0);
    if (weight === 0) continue;
    words.push({
      tokens,
      confidence: Math.min(1, rawConfidence / 100),
      weight,
    });
  }
  if (words.length === 0) return null;

  const totalWeight = words.reduce((sum, word) => sum + word.weight, 0);
  const weightedConfidence =
    words.reduce((sum, word) => sum + word.confidence * word.weight, 0) /
    totalWeight;
  const minConfidence = options.minConfidence ?? OCR_MIN_MEAN_CONFIDENCE;
  if (
    !Number.isFinite(weightedConfidence) ||
    weightedConfidence < minConfidence
  ) {
    return null;
  }
  const fullText = words.flatMap((word) => word.tokens).join(' ');
  const text = truncateOcrText(
    fullText,
    options.maxTextChars ?? OCR_MAX_TEXT_CHARS,
  );
  if (!text) return null;
  return {
    text,
    confidence: Math.round(weightedConfidence * 10_000) / 10_000,
  };
}

function killChild(child: ChildProcess): void {
  try {
    if (child.pid && process.platform !== 'win32') {
      process.kill(-child.pid, 'SIGKILL');
      return;
    }
  } catch {
    // Fall through to the direct child kill below.
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // The process already exited or was never started.
  }
}

function runTesseract(
  binary: string,
  args: readonly string[],
  input: Buffer,
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stdoutBytes = 0;
    const state: { timer?: NodeJS.Timeout } = {};
    let child: ChildProcess;
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      if (state.timer) clearTimeout(state.timer);
      resolve(value);
    };
    try {
      child = spawn(binary, [...args], {
        stdio: ['pipe', 'pipe', 'ignore'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }
    state.timer = setTimeout(() => {
      killChild(child);
      finish(null);
    }, timeoutMs);
    child.once('error', () => finish(null));
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > OCR_MAX_OUTPUT_BYTES) {
        killChild(child);
        finish(null);
        return;
      }
      stdout += chunk.toString('utf8');
    });
    child.once('close', (code) => {
      finish(code === 0 ? stdout : null);
    });
    child.stdin?.on('error', () => {
      // The engine may exit before consuming stdin; the close/error path reports it.
    });
    child.stdin?.end(input);
  });
}

/**
 * Runs the local tesseract binary over captured raster bytes via stdin/stdout.
 * PNG/JPEG within the pixel/byte caps are recognized with the bundled or
 * configured language data. Missing engines, timeouts, spawn errors, corrupt
 * inputs and low-confidence output all resolve to null; this function never
 * rejects, so capture can record a null OCR result without failing the media.
 */
export async function recognizeImageText(
  bytes: Buffer,
  options: OcrOptions = {},
): Promise<OcrExtraction | null> {
  try {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length === 0 ||
      bytes.length > OCR_MAX_INPUT_BYTES
    ) {
      return null;
    }
    const format = detectImageFormat(bytes);
    if (
      !format ||
      (format.mime !== 'image/png' && format.mime !== 'image/jpeg')
    ) {
      return null;
    }
    if (
      format.width === null ||
      format.height === null ||
      format.width <= 0 ||
      format.height <= 0 ||
      format.width * format.height > OCR_MAX_PIXELS
    ) {
      return null;
    }

    const tesseractPath =
      options.tesseractPath?.trim() ||
      process.env.OCR_TESSERACT_PATH?.trim() ||
      'tesseract';
    const tessdataDir =
      options.tessdataDir?.trim() ||
      process.env.OCR_TESSDATA_DIR?.trim() ||
      undefined;
    const language =
      options.language?.trim() ||
      process.env.OCR_LANGUAGE?.trim() ||
      OCR_DEFAULT_LANGUAGE;
    const timeoutMs =
      options.timeoutMs ??
      clampNumber(
        process.env.OCR_TIMEOUT_MS,
        OCR_DEFAULT_TIMEOUT_MS,
        1,
        120_000,
      );
    const maxTextChars = options.maxTextChars ?? OCR_MAX_TEXT_CHARS;
    const minConfidence = options.minConfidence ?? OCR_MIN_MEAN_CONFIDENCE;
    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0 ||
      !Number.isFinite(maxTextChars) ||
      maxTextChars <= 0 ||
      !Number.isFinite(minConfidence)
    ) {
      return null;
    }

    const args = [
      'stdin',
      'stdout',
      '-l',
      language,
      '--psm',
      '3',
      '--oem',
      '1',
      ...(tessdataDir ? ['--tessdata-dir', tessdataDir] : []),
      '-c',
      'tessedit_create_tsv=1',
    ];
    const tsv = await runTesseract(tesseractPath, args, bytes, timeoutMs);
    if (tsv === null) return null;
    return parseTesseractTsv(tsv, { maxTextChars, minConfidence });
  } catch {
    return null;
  }
}
