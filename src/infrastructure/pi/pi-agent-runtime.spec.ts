import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  type TranscriptContext,
} from '@earendil-works/pi-ai';
import { PiAgentError, PiAgentRuntime } from './pi-agent-runtime';

describe('PiAgentRuntime', () => {
  const faux = fauxProvider({});
  const models = createModels();
  models.setProvider(faux.provider);
  const runtime = new PiAgentRuntime(models);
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
});
