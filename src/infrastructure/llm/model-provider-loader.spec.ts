import type { ConfigService } from '@nestjs/config';
import { ModelConfigStore } from './model-config-store';
import { resolve } from 'node:path';
import { ModelProviderLoader } from './model-provider-loader';

function config(kind: 'language' | 'decision') {
  return {
    models: {
      providers: {
        p: {
          package: 'fake-package',
          create: 'createP',
          options: { baseURL: 'https://chosen.example/v1', name: 'p' },
          apiKeyEnvs: ['P_KEY_1', 'P_KEY_2'],
        },
      },
      roles: {
        writer: {
          kind,
          routes: [
            {
              provider: 'p',
              model: 'writer-model',
              capabilities: { vision: true },
            },
          ],
        },
        reviewer: {
          kind: 'language',
          routes: [{ provider: 'p', model: 'reviewer-model' }],
        },
        story_gate: {
          kind: 'decision',
          routes: [{ provider: 'p', model: 'gate-model' }],
        },
      },
    },
  };
}

function store(kind: 'language' | 'decision'): ModelConfigStore {
  return { load: () => config(kind) } as unknown as ModelConfigStore;
}

describe('ModelProviderLoader', () => {
  it('loads the real provider packages named in config/config.json without calling them', async () => {
    const realStore = new ModelConfigStore({
      get: (key: string) =>
        key === 'MODEL_CONFIG_PATH' ? resolve('config/config.json') : undefined,
    } as unknown as ConfigService);
    const loader = new ModelProviderLoader(realStore);
    loader.env = { SOCIALRADIO_AI_GATEWAY_API_KEY: 'test' };
    const writers = await loader.candidatesFor('writer');
    const gates = await loader.candidatesFor('story_gate');
    expect(writers.length).toBeGreaterThan(0);
    expect(writers[0].providerId).toBe('vercel-ai-gateway');
    expect(writers[0].modelId).toBe('deepseek/deepseek-v4.1-flash');
    expect(gates[0].kind).toBe('decision');
    expect(gates[0].modelId).toBe('typesafe-ai/jev');
  });
  it('creates a candidate per key in route order and passes provider options plus the key', async () => {
    const loader = new ModelProviderLoader(store('language'));
    loader.env = { P_KEY_1: 'one', P_KEY_2: 'two' };
    const factory = jest.fn((opts: Record<string, unknown>) => ({
      languageModel: (model: string) => ({ model, opts }),
    }));
    loader.loadModule = jest.fn(() => Promise.resolve({ createP: factory }));

    const candidates = await loader.candidatesFor('writer');

    expect(candidates.map((c) => c.apiKeyEnv)).toEqual(['P_KEY_1', 'P_KEY_2']);
    expect(candidates[0].model).toMatchObject({ model: 'writer-model' });
    expect(factory).toHaveBeenNthCalledWith(1, {
      baseURL: 'https://chosen.example/v1',
      name: 'p',
      apiKey: 'one',
    });
  });

  it('uses decisionModel for a decision role', async () => {
    const loader = new ModelProviderLoader(store('decision'));
    loader.env = { P_KEY_1: 'one' };
    const decisionModel = jest.fn((model: string) => ({
      decisionModel: model,
    }));
    loader.loadModule = jest.fn(() =>
      Promise.resolve({
        createP: () => ({ decisionModel }),
      }),
    );

    const [candidate] = await loader.candidatesFor('story_gate');

    expect(decisionModel).toHaveBeenCalledWith('gate-model');
    expect(candidate).toMatchObject({
      kind: 'decision',
      model: { decisionModel: 'gate-model' },
    });
  });

  it('skips keys whose environment variable is missing', async () => {
    const loader = new ModelProviderLoader(store('language'));
    loader.env = { P_KEY_1: 'one' };
    loader.loadModule = jest.fn(() =>
      Promise.resolve({
        createP: () => ({ languageModel: (model: string) => ({ model }) }),
      }),
    );

    const candidates = await loader.candidatesFor('writer');

    expect(candidates).toHaveLength(1);
  });

  it('reports whether any configured route supports images', () => {
    const loader = new ModelProviderLoader(store('language'));
    expect(loader.supportsImages('writer')).toBe(true);
    expect(loader.supportsImages('reviewer')).toBe(false);
  });
});
