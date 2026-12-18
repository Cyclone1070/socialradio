import type { ConfigService } from '@nestjs/config';
import { resolvePiModelConfig } from './pi-model-config';

function configWith(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

describe('resolvePiModelConfig', () => {
  it('reads the writer provider and model from PI_WRITER_*', () => {
    const config = configWith({
      PI_WRITER_PROVIDER: 'openai',
      PI_WRITER_MODEL: 'writer-model',
    });

    expect(resolvePiModelConfig(config, 'writer')).toEqual({
      provider: 'openai',
      model: 'writer-model',
    });
  });

  it('reads the reviewer provider and model from PI_REVIEWER_*', () => {
    const config = configWith({
      PI_REVIEWER_PROVIDER: 'anthropic',
      PI_REVIEWER_MODEL: 'reviewer-model',
    });

    expect(resolvePiModelConfig(config, 'reviewer')).toEqual({
      provider: 'anthropic',
      model: 'reviewer-model',
    });
  });

  it('passes through an optional role-specific base URL override', () => {
    const config = configWith({
      PI_WRITER_PROVIDER: 'openrouter',
      PI_WRITER_MODEL: 'amazon/nova-lite-v1',
      PI_WRITER_BASE_URL: '  http://mocks:4010/v1  ',
      PI_REVIEWER_PROVIDER: 'anthropic',
      PI_REVIEWER_MODEL: 'reviewer-model',
      PI_REVIEWER_BASE_URL: 'http://reviewer-mock:4010/v1',
    });

    expect(resolvePiModelConfig(config, 'writer')).toEqual({
      provider: 'openrouter',
      model: 'amazon/nova-lite-v1',
      baseUrl: 'http://mocks:4010/v1',
    });
    expect(resolvePiModelConfig(config, 'reviewer')).toEqual({
      provider: 'anthropic',
      model: 'reviewer-model',
      baseUrl: 'http://reviewer-mock:4010/v1',
    });
  });

  it('omits a blank base URL so the builtin endpoint stays in use', () => {
    const config = configWith({
      PI_WRITER_PROVIDER: 'openai',
      PI_WRITER_MODEL: 'writer-model',
      PI_WRITER_BASE_URL: '   ',
    });

    expect(resolvePiModelConfig(config, 'writer')).toEqual({
      provider: 'openai',
      model: 'writer-model',
    });
  });

  it('does not silently default a missing writer provider', () => {
    expect(() =>
      resolvePiModelConfig(configWith({ PI_WRITER_MODEL: 'm' }), 'writer'),
    ).toThrow('PI_WRITER_PROVIDER');
  });

  it('does not silently default a missing writer model', () => {
    expect(() =>
      resolvePiModelConfig(configWith({ PI_WRITER_PROVIDER: 'p' }), 'writer'),
    ).toThrow('PI_WRITER_MODEL');
  });

  it('treats blank reviewer settings as missing', () => {
    expect(() =>
      resolvePiModelConfig(
        configWith({ PI_REVIEWER_PROVIDER: '   ', PI_REVIEWER_MODEL: 'm' }),
        'reviewer',
      ),
    ).toThrow('PI_REVIEWER_PROVIDER');
    expect(() =>
      resolvePiModelConfig(
        configWith({ PI_REVIEWER_PROVIDER: 'p', PI_REVIEWER_MODEL: '  ' }),
        'reviewer',
      ),
    ).toThrow('PI_REVIEWER_MODEL');
  });

  it('fails clearly when ConfigService is unavailable', () => {
    expect(() => resolvePiModelConfig(undefined, 'writer')).toThrow(
      'PI_WRITER_PROVIDER',
    );
  });
});
