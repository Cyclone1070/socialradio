import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { Agent } from '@earendil-works/pi-agent-core';
import {
  PI_RESPONSE_TOOL_NAME,
  PiAgentError,
  PiAgentRuntime,
  PiStructuredAnswerError,
  sumUsage,
} from './pi-agent-runtime';

describe('PiAgentRuntime', () => {
  const faux = fauxProvider({});
  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = new PiAgentRuntime(models, Agent);
  const model = faux.getModel();

  const openSession = () =>
    runtime.openSession({
      systemPrompt: 'You write radio scripts.',
      provider: model.provider,
      model: model.id,
    });

  beforeEach(() => {
    faux.setResponses([]);
  });

  it('returns visible assistant text and token usage', async () => {
    faux.setResponses([
      fauxAssistantMessage([
        fauxThinking('hidden reasoning'),
        fauxText('Visible answer.'),
      ]),
    ]);

    const reply = await openSession().prompt('Say something.');

    expect(reply.text).toBe('Visible answer.');
    expect(reply.stopReason).toBe('stop');
    expect(reply.usage.totalTokens).toBeGreaterThan(0);
  });

  it('reuses one in-memory transcript across turns without tools', async () => {
    let roles: string[] = [];
    let firstSystemMessage: unknown;
    const captureContext = (context: TranscriptContext) => {
      roles = context.messages.map((message) => message.role);
      firstSystemMessage = context.messages[0];
      return fauxAssistantMessage([fauxText('second answer')]);
    };
    faux.setResponses([
      fauxAssistantMessage([fauxText('first answer')]),
      captureContext,
    ]);
    const session = openSession();

    await session.prompt('first question');
    const reply = await session.prompt('second question');

    expect(reply.text).toBe('second answer');
    expect(roles).toEqual(['system', 'user', 'assistant', 'user']);
    expect(firstSystemMessage).not.toHaveProperty('toolsAdded');
  });

  it('passes stored image bytes as Pi image content when the model supports them', async () => {
    const session = openSession();
    let seen: unknown;
    faux.setResponses([
      (context) => {
        const user = [...context.messages]
          .reverse()
          .find((message) => message.role === 'user');
        seen = user?.content;
        return fauxAssistantMessage([fauxText('I saw the photo.')]);
      },
    ]);

    expect(session.supportsImages).toBe(true);
    const reply = await session.prompt('Inspect this image.', [
      { mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
    ]);

    expect(reply.text).toBe('I saw the photo.');
    expect(seen).toEqual([
      { type: 'text', text: 'Inspect this image.' },
      {
        type: 'image',
        data: 'iVBORw0KGgo=',
        mimeType: 'image/png',
      },
    ]);
  });

  it('refuses image content for a text-only model before calling it', async () => {
    const textOnly = fauxProvider({
      models: [{ id: 'faux-text-only', input: ['text'] }],
    });
    const textOnlyModels = createModels();
    textOnlyModels.setProvider(textOnly.provider);
    const textOnlyRuntime = new PiAgentRuntime(textOnlyModels, Agent);
    const model = textOnly.getModel();
    const session = textOnlyRuntime.openSession({
      systemPrompt: 'Read text only.',
      provider: model.provider,
      model: model.id,
    });

    expect(session.supportsImages).toBe(false);
    await expect(
      session.prompt('Inspect this image.', [
        { mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
      ]),
    ).rejects.toThrow('does not accept image input');
    expect(textOnly.state.callCount).toBe(0);
  });

  it('throws a PiAgentError when the provider reports an error turn', async () => {
    const session = openSession();

    await expect(session.prompt('fail please')).rejects.toThrow(PiAgentError);
    await expect(session.prompt('fail please')).rejects.toThrow(
      'No more faux responses queued',
    );
  });

  it('rejects an unknown provider/model pair', () => {
    expect(() =>
      runtime.openSession({
        systemPrompt: 'You write radio scripts.',
        provider: 'missing-provider',
        model: 'missing-model',
      }),
    ).toThrow('Pi model not found: missing-provider/missing-model');
  });

  it('overrides the builtin model base URL when one is configured', async () => {
    const base = fauxProvider({});
    const baseProvider = base.provider;
    const capturedBaseUrls: string[] = [];
    const modelsForOverride = createModels();
    modelsForOverride.setProvider({
      ...baseProvider,
      streamSimple: (requestModel, context, options) => {
        capturedBaseUrls.push(requestModel.baseUrl);
        return baseProvider.streamSimple(requestModel, context, options);
      },
    });
    base.setResponses([fauxAssistantMessage([fauxText('local answer')])]);
    const localRuntime = new PiAgentRuntime(modelsForOverride, Agent);
    const localModel = base.getModel();

    const reply = await localRuntime
      .openSession({
        systemPrompt: 'You write radio scripts.',
        provider: localModel.provider,
        model: localModel.id,
        baseUrl: 'http://mocks:4010/v1/',
      })
      .prompt('Say something.');

    expect(capturedBaseUrls).toEqual(['http://mocks:4010/v1']);
    expect(reply.text).toBe('local answer');
  });
});

describe('PiAgentRuntime structured answers', () => {
  const fauxStructured = fauxProvider({});
  const structuredModels = createModels();
  structuredModels.setProvider(fauxStructured.provider);
  const structuredRuntime = new PiAgentRuntime(structuredModels, Agent);
  const structuredModel = fauxStructured.getModel();
  const session = () =>
    structuredRuntime.openSession({
      systemPrompt: 'Answer in the supplied shape.',
      provider: structuredModel.provider,
      model: structuredModel.id,
    });
  const spec = {
    jsonSchema: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
      additionalProperties: false,
    },
    parse: (value: unknown): boolean => {
      if (
        typeof value !== 'object' ||
        value === null ||
        typeof (value as { ok?: unknown }).ok !== 'boolean'
      ) {
        throw new Error('not the agreed shape');
      }
      return (value as { ok: boolean }).ok;
    },
  };

  beforeEach(() => fauxStructured.setResponses([]));

  it('reads the titled respond tool call and returns its parsed value and usage', async () => {
    fauxStructured.setResponses([
      fauxAssistantMessage([fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: true })]),
    ]);
    const reply = await session().promptStructured('Give the answer.', spec);
    expect(reply.value).toBe(true);
    expect(reply.usage.totalTokens).toBeGreaterThan(0);
    expect(fauxStructured.state.callCount).toBe(1);
  });

  it('declares one respond tool with the Zod JSON schema and constrained sampling hint', async () => {
    let tools: unknown[] = [];
    fauxStructured.setResponses([
      (context) => {
        tools = context.messages.flatMap((message) =>
          message.role === 'system' ? (message.toolsAdded ?? []) : [],
        );
        return fauxAssistantMessage([
          fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: true }),
        ]);
      },
    ]);

    await session().promptStructured('Give the answer.', spec);

    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({
      name: PI_RESPONSE_TOOL_NAME,
      parameters: spec.jsonSchema,
      constrainedSampling: { type: 'json_schema', strict: 'prefer' },
    });
  });

  it('sums every usage field and keeps provider-reported cost', () => {
    const first = fauxAssistantMessage([fauxText('first')]);
    const second = fauxAssistantMessage([fauxText('second')]);
    first.usage = {
      input: 1,
      output: 2,
      cacheRead: 3,
      cacheWrite: 4,
      cacheWrite1h: 5,
      reasoning: 6,
      imageOutput: 7,
      totalTokens: 28,
      cost: {
        input: 10,
        output: 20,
        cacheRead: 30,
        cacheWrite: 40,
        total: 50,
        totalFromProvider: true,
      },
    };
    second.usage = {
      input: 100,
      output: 200,
      cacheRead: 300,
      cacheWrite: 400,
      cacheWrite1h: 500,
      reasoning: 600,
      imageOutput: 700,
      totalTokens: 2800,
      cost: {
        input: 1000,
        output: 2000,
        cacheRead: 3000,
        cacheWrite: 4000,
        total: 5000,
      },
    };

    expect(sumUsage([first, second])).toEqual({
      input: 101,
      output: 202,
      cacheRead: 303,
      cacheWrite: 404,
      cacheWrite1h: 505,
      reasoning: 606,
      imageOutput: 707,
      totalTokens: 2828,
      cost: {
        input: 1010,
        output: 2020,
        cacheRead: 3030,
        cacheWrite: 4040,
        total: 5050,
        totalFromProvider: true,
      },
    });
  });

  it('does not issue another provider request when the first respond call has invalid arguments', async () => {
    const callCountBefore = fauxStructured.state.callCount;
    fauxStructured.setResponses([
      fauxAssistantMessage([
        fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: 'not-a-boolean' }),
      ]),
      fauxAssistantMessage([fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: true })]),
    ]);

    await expect(
      session().promptStructured('Give the answer.', spec),
    ).rejects.toThrow(PiStructuredAnswerError);
    expect(fauxStructured.state.callCount - callCountBefore).toBe(1);
  });

  it('fails closed for invalid arguments, a wrong name, two calls and no call', async () => {
    const cases: Array<ReturnType<typeof fauxAssistantMessage>> = [
      fauxAssistantMessage([
        fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: 'not-a-boolean' }),
      ]),
      fauxAssistantMessage([fauxToolCall('other-tool', { ok: true })]),
      fauxAssistantMessage([
        fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: true }),
        fauxToolCall(PI_RESPONSE_TOOL_NAME, { ok: false }),
      ]),
      fauxAssistantMessage([fauxText('just prose')]),
    ];
    for (const response of cases) {
      fauxStructured.setResponses([response]);
      await expect(
        session().promptStructured('Give the answer.', spec),
      ).rejects.toThrow(PiStructuredAnswerError);
    }
  });
});

const MOCK = resolve(__dirname, '../../../deployment/mocks/model-server.mts');

const freePort = async (): Promise<number> => {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the mock test could not allocate a port');
  }
  const port = address.port;
  await new Promise<void>((resolveClose, reject) => {
    server.close((error) => (error ? reject(error) : resolveClose()));
  });
  return port;
};

interface Completion {
  choices: {
    finish_reason: string;
    message?: {
      content?: string | null;
      tool_calls?: {
        type: string;
        function: { name: string; arguments: string };
      }[];
    };
    delta?: {
      content?: string;
      tool_calls?: { function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { total_tokens: number };
}

const toolRequest = (stream: boolean): Record<string, unknown> => ({
  model: 'mock-gate-model',
  stream,
  messages: [
    { role: 'system', content: 'Social Radio script reviewer' },
    { role: 'user', content: '=== SCRIPT TO REVIEW ===\nA script.' },
  ],
  tools: [
    {
      type: 'function',
      function: { name: 'respond', parameters: { type: 'object' } },
    },
  ],
});

describe('Tier 1 model mock structured responses', () => {
  let child: ChildProcess | undefined;
  let baseUrl = '';
  let startupOutput = '';

  beforeAll(async () => {
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [MOCK], {
      env: { ...process.env, MOCK_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      startupOutput += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      startupOutput += chunk.toString('utf8');
    });

    for (let attempt = 0; attempt < 100; attempt += 1) {
      try {
        const response = await fetch(`${baseUrl}/health`);
        if (response.ok) return;
      } catch {
        // The child is still starting.
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
    }
    throw new Error(`model mock did not start: ${startupOutput}`);
  });

  afterAll(async () => {
    if (!child || child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.kill('SIGTERM');
    await exited;
  });

  const post = async (body: Record<string, unknown>): Promise<Response> => {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(200);
    return response;
  };

  it('returns plain gate content when no tool is offered', async () => {
    const response = await post({
      model: 'mock-gate-model',
      stream: false,
      messages: [
        { role: 'system', content: 'Social Radio story gate' },
        { role: 'user', content: 'Judge the complete stored material.' },
      ],
    });
    const body = (await response.json()) as Completion;
    const choice = body.choices[0];
    expect(choice.finish_reason).toBe('stop');
    expect(choice.message?.tool_calls).toBeUndefined();
    expect(JSON.parse(choice.message?.content ?? '{}')).toMatchObject({
      verdict: 'good',
    });
  });

  it('answers a non-streamed structured reviewer request with one respond tool call', async () => {
    const body = (await (await post(toolRequest(false))).json()) as Completion;
    const choice = body.choices[0];
    expect(choice.finish_reason).toBe('tool_calls');
    expect(choice.message?.content).toBeNull();
    expect(choice.message?.tool_calls).toHaveLength(1);
    expect(choice.message?.tool_calls?.[0]).toMatchObject({
      type: 'function',
      function: { name: 'respond' },
    });
    expect(
      JSON.parse(choice.message?.tool_calls?.[0].function.arguments ?? 'null'),
    ).toEqual({ issues: [] });
  });

  it('streams a structured reviewer answer as a respond tool call, not prose', async () => {
    const response = await post(toolRequest(true));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice('data: '.length).trim())
      .filter((line) => line !== '[DONE]')
      .map((line) => JSON.parse(line) as Completion);

    const calls = events.flatMap((event) =>
      (event.choices[0]?.delta?.tool_calls ?? []).flatMap((call) => {
        const fn = call.function;
        return fn?.name ? [fn] : [];
      }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('respond');
    expect(JSON.parse(calls[0].arguments ?? 'null')).toEqual({ issues: [] });
    const prose = events
      .map((event) => event.choices[0]?.delta?.content ?? '')
      .join('');
    expect(prose).toBe('');
    expect(
      events.some((event) => event.choices[0]?.finish_reason === 'tool_calls'),
    ).toBe(true);
    expect(events.find((event) => event.usage)?.usage?.total_tokens).toBe(20);
  });
});
