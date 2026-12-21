import { createDeepSeek } from '@ai-sdk/deepseek';
import {
  DEEPSEEK_VISION_MODELS,
  DeepSeekLlmProvider,
  isDeepSeekVisionModel,
} from './deepseek-llm-provider';

jest.mock('@ai-sdk/deepseek', () => ({ createDeepSeek: jest.fn() }));

const mockCreateDeepSeek = createDeepSeek as jest.Mock;

describe('DeepSeekLlmProvider', () => {
  beforeEach(() => jest.clearAllMocks());

  it('constructs its own SDK model from the provider-neutral connection settings', () => {
    const modelFactory = jest.fn(() => ({ modelId: 'deepseek-chat' }));
    mockCreateDeepSeek.mockReturnValue(modelFactory);
    const provider = new DeepSeekLlmProvider();

    const model = provider.createLanguageModel({
      apiKey: 'key',
      baseURL: 'https://deepseek.example/v1',
      model: 'deepseek-chat',
    });

    expect(mockCreateDeepSeek).toHaveBeenCalledWith({
      apiKey: 'key',
      baseURL: 'https://deepseek.example/v1',
    });
    expect(modelFactory).toHaveBeenCalledWith('deepseek-chat');
    expect(model).toEqual({ modelId: 'deepseek-chat' });
  });

  it('owns the DeepSeek vision allowlist', () => {
    const provider = new DeepSeekLlmProvider();

    expect(provider.id).toBe('deepseek');
    expect(provider.supportsVision(DEEPSEEK_VISION_MODELS[0])).toBe(true);
    expect(provider.supportsVision('deepseek-chat')).toBe(false);
    expect(isDeepSeekVisionModel(DEEPSEEK_VISION_MODELS[0])).toBe(true);
  });
});
