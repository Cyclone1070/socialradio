import { z } from 'zod';
import {
  SpeechRenderError,
  type RenderedClip,
  type SpeechRenderJob,
  type SpeechRenderResult,
  type SpeechRenderer,
} from '../speech-renderer';

export const HTTP_LIBRA_OPENVOICE_RENDERER_ID = 'libra-openvoice-v2';

export interface HttpLibraOpenVoiceRendererOptions {
  /** Base URL of the Modal worker. The adapter appends /v1/render. */
  url: string;
  token: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

const manifestSchema = z
  .object({
    protocolVersion: z.literal(1),
    jobId: z.string().min(1),
    rendererId: z.string().min(1),
    clips: z.array(
      z
        .object({
          turnId: z.string().min(1),
          part: z.string().regex(/^clip-\d+$/),
        })
        .strict(),
    ),
  })
  .strict();

type RenderManifest = z.infer<typeof manifestSchema>;

function endpointFrom(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`VOICE_RENDERER_URL is not a URL: "${url}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('VOICE_RENDERER_URL must use http or https');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('VOICE_RENDERER_URL must not carry a query or fragment');
  }
  return `${parsed.toString().replace(/\/+$/, '')}/v1/render`;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Only a handful of connect-time failures are known to happen before the
 * server could have accepted and started the paid job. Timeouts/resets after
 * dispatch are ambiguous and are not retried automatically. */
function isPreAcceptanceError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError')
    return false;
  const cause = (error as Error & { cause?: { code?: unknown } }).cause;
  return (
    typeof cause?.code === 'string' &&
    ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(cause.code)
  );
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  return undefined;
}

/**
 * HTTP client for the GPU render worker. Transport and 429/5xx failures are
 * marked retryable so the orchestrator can resend the identical job. Invalid
 * jobs and invalid worker payloads are not retryable.
 */
export class HttpLibraOpenVoiceRenderer implements SpeechRenderer {
  readonly id = HTTP_LIBRA_OPENVOICE_RENDERER_ID;
  private readonly endpoint: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: HttpLibraOpenVoiceRendererOptions) {
    if (!options.url.trim()) throw new Error('VOICE_RENDERER_URL is required');
    if (!options.token.trim())
      throw new Error('VOICE_RENDERER_TOKEN is required');
    const timeoutMs = options.timeoutMs ?? 180_000;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error('VOICE_RENDERER_TIMEOUT_MS must be a positive number');
    }
    this.endpoint = endpointFrom(options.url.trim());
    this.token = options.token;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async render(job: SpeechRenderJob): Promise<SpeechRenderResult> {
    let timeoutMs = this.timeoutMs;
    if (job.deadlineAtEpochMs !== undefined) {
      const remaining = job.deadlineAtEpochMs - Date.now();
      if (remaining <= 0) {
        throw new SpeechRenderError('speech render deadline exceeded', false);
      }
      // Transport guard sits just beyond the server-owned deadline: the
      // worker returns its explicit deadline outcome first.
      timeoutMs = remaining + 5_000;
    }

    let response: Response;
    try {
      response = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(job),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new SpeechRenderError(
        `speech renderer request failed: ${errorDetail(error)}`,
        isPreAcceptanceError(error),
      );
    }

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      let retryAfter: number | undefined;
      if (response.status === 429) {
        retryAfter = retryAfterMs(response.headers.get('retry-after'));
      }
      const retryable =
        response.status === 429 ||
        (response.status >= 500 && response.status !== 504);
      throw new SpeechRenderError(
        `speech renderer returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        retryable,
        retryAfter,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('multipart/form-data')) {
      throw new SpeechRenderError(
        'speech renderer did not return a multipart result',
        false,
      );
    }

    let form: FormData;
    try {
      form = await response.formData();
    } catch (error) {
      throw new SpeechRenderError(
        `speech renderer returned invalid multipart data: ${errorDetail(error)}`,
        false,
      );
    }

    const manifestText = form.get('manifest');
    if (typeof manifestText !== 'string') {
      throw new SpeechRenderError(
        'speech renderer result has no manifest part',
        false,
      );
    }
    let manifest: RenderManifest;
    try {
      manifest = manifestSchema.parse(JSON.parse(manifestText));
    } catch (error) {
      throw new SpeechRenderError(
        `speech renderer result manifest is invalid: ${errorDetail(error)}`,
        false,
      );
    }

    const clips: RenderedClip[] = [];
    for (const entry of manifest.clips) {
      const part = form.get(entry.part);
      if (part === null || typeof part === 'string') {
        throw new SpeechRenderError(
          `speech renderer result is missing clip part "${entry.part}"`,
          false,
        );
      }
      clips.push({
        turnId: entry.turnId,
        audio: new Uint8Array(await part.arrayBuffer()),
        sampleRate: 24000,
        channels: 1,
      });
    }

    return {
      jobId: manifest.jobId,
      rendererId: manifest.rendererId,
      clips,
    };
  }
}
