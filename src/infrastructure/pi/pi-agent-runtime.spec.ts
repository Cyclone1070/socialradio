import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { Agent } from '@earendil-works/pi-agent-core';
import { PiAgentError, PiAgentRuntime } from './pi-agent-runtime';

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
