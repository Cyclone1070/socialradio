import { createServer, type Server } from 'node:http';
import { HttpLibraOpenVoiceRenderer } from './http-libra-openvoice.renderer';
import { canonicalSpeechWav } from '../speech-audio';
import { buildSpeechJob } from '../speech-plan';
import type { SpeechRenderJob } from '../speech-renderer';
import { Script, Turn } from '../types';
import { testVoiceCatalog } from '../voice-catalog.fixture';
import { createVoiceCaster } from '../voices';

const turn = (speaker: string, text: string): Turn => ({
  speaker,
  text,
  delivery: { style: 'warm' },
});
const script: Script = {
  slotId: 'slot-1',
  kind: 'call_in',
  storyIds: ['story-1'],
  turns: [turn('Nina', 'Welcome.'), turn('Sam', 'Hello.')],
};

function fixtureJob(): SpeechRenderJob {
  const catalog = testVoiceCatalog();
  const casting = createVoiceCaster(catalog).cast(script.turns);
  return buildSpeechJob(script, catalog, casting);
}

const wav = (bytes = 800): Buffer =>
  canonicalSpeechWav(Buffer.alloc(bytes * 2, 1));

interface ServerReply {
  status: number;
  contentType?: string;
  body: Buffer | string;
}

async function startServer(
  replyFor: (job: SpeechRenderJob) => ServerReply,
): Promise<{
  url: string;
  requests: Array<{
    url?: string;
    authorization?: string | string[];
    job: SpeechRenderJob;
  }>;
  close: () => Promise<void>;
}> {
  const requests: Array<{
    url?: string;
    authorization?: string | string[];
    job: SpeechRenderJob;
  }> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const job = JSON.parse(
        Buffer.concat(chunks).toString(),
      ) as SpeechRenderJob;
      requests.push({
        url: request.url,
        authorization: request.headers.authorization,
        job,
      });
      const reply = replyFor(job);
      response.writeHead(reply.status, {
        'content-type': reply.contentType ?? 'application/json',
      });
      response.end(reply.body);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('no test server address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function multipart(
  boundary: string,
  manifest: object,
  parts: Array<{ name: string; bytes: Buffer }>,
): Buffer {
  const chunks: Buffer[] = [];
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="manifest"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(manifest)}\r\n`,
    ),
  );
  for (const part of parts) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"; filename="${part.name}.wav"\r\nContent-Type: audio/wav\r\n\r\n`,
      ),
    );
    chunks.push(part.bytes, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

function successResponse(job: SpeechRenderJob): ServerReply {
  const boundary = 'voice-render-test-boundary';
  const clips = job.turns.map((entry, index) => ({
    turnId: entry.turnId,
    part: `clip-${index}`,
  }));
  const manifest = {
    protocolVersion: 1,
    jobId: job.jobId,
    rendererId: 'libra-openvoice-v2',
    clips,
  };
  return {
    status: 200,
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: multipart(
      boundary,
      manifest,
      clips.map((clip) => ({ name: clip.part, bytes: wav() })),
    ),
  };
}

describe('HttpLibraOpenVoiceRenderer', () => {
  it('sends the whole job with bearer auth and returns canonical clips from the manifest', async () => {
    const server = await startServer(successResponse);
    try {
      const renderer = new HttpLibraOpenVoiceRenderer({
        url: server.url,
        token: 'secret-token',
      });
      const job = fixtureJob();
      const result = await renderer.render(job);

      expect(server.requests).toHaveLength(1);
      expect(server.requests[0].url).toBe('/v1/render');
      expect(server.requests[0].authorization).toBe('Bearer secret-token');
      expect(server.requests[0].job).toEqual(job);
      expect(result.jobId).toBe(job.jobId);
      expect(result.rendererId).toBe('libra-openvoice-v2');
      expect(result.clips.map((clip) => clip.turnId)).toEqual([
        'turn-0',
        'turn-1',
      ]);
      expect(Buffer.from(result.clips[0].audio).equals(wav())).toBe(true);
      expect(result.clips[0].sampleRate).toBe(24000);
      expect(result.clips[0].channels).toBe(1);
    } finally {
      await server.close();
    }
  });

  it('marks 429/5xx as retryable and 4xx as not retryable', async () => {
    for (const [status, retryable] of [
      [429, true],
      [500, true],
      [400, false],
    ] as const) {
      const server = await startServer(() => ({ status, body: 'nope' }));
      try {
        const renderer = new HttpLibraOpenVoiceRenderer({
          url: server.url,
          token: 't',
        });
        await expect(renderer.render(fixtureJob())).rejects.toMatchObject({
          retryable,
        });
      } finally {
        await server.close();
      }
    }
  });

  it('rejects an invalid multipart result and a missing clip part', async () => {
    const server = await startServer((job) => ({
      status: 200,
      contentType: 'multipart/form-data; boundary=missing-boundary',
      body: multipart(
        'missing-boundary',
        {
          protocolVersion: 1,
          jobId: job.jobId,
          rendererId: 'libra-openvoice-v2',
          clips: [{ turnId: 'turn-0', part: 'clip-0' }],
        },
        [],
      ),
    }));
    try {
      const renderer = new HttpLibraOpenVoiceRenderer({
        url: server.url,
        token: 't',
      });
      await expect(renderer.render(fixtureJob())).rejects.toThrow(
        /missing clip part "clip-0"/,
      );
    } finally {
      await server.close();
    }

    const bad = await startServer(() => ({
      status: 200,
      contentType: 'application/json',
      body: '{}',
    }));
    try {
      const renderer = new HttpLibraOpenVoiceRenderer({
        url: bad.url,
        token: 't',
      });
      await expect(renderer.render(fixtureJob())).rejects.toThrow(
        /multipart result/,
      );
    } finally {
      await bad.close();
    }
  });

  it('rejects an unusable URL at construction rather than at request time', () => {
    expect(
      () => new HttpLibraOpenVoiceRenderer({ url: 'not a url', token: 't' }),
    ).toThrow(/not a URL/);
    expect(
      () =>
        new HttpLibraOpenVoiceRenderer({
          url: 'ftp://example.test',
          token: 't',
        }),
    ).toThrow(/http or https/);
  });
});
