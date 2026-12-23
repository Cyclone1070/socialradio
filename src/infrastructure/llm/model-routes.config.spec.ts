import { readFileSync } from 'node:fs';
import { parseModelRoutingConfig } from './model-routes.config';

function valid() {
  return {
    models: {
      providers: {
        p: {
          package: 'fake-package',
          create: 'createP',
          apiKeyEnvs: ['P_KEY'],
        },
      },
      roles: {
        writer: { kind: 'language', routes: [{ provider: 'p', model: 'm' }] },
        reviewer: { kind: 'language', routes: [{ provider: 'p', model: 'm' }] },
        story_gate: {
          kind: 'decision',
          routes: [{ provider: 'p', model: 'd' }],
        },
      },
    },
  };
}

describe('parseModelRoutingConfig', () => {
  it('validates the checked-in config/config.json', () => {
    const raw = readFileSync('config/config.json', 'utf8');
    expect(() => parseModelRoutingConfig(JSON.parse(raw))).not.toThrow();
  });
  it('accepts a valid model routing config', () => {
    expect(parseModelRoutingConfig(valid()).models.roles.writer.routes).toEqual(
      [{ provider: 'p', model: 'm' }],
    );
  });

  it('rejects a route that references an unknown provider', () => {
    const config = valid();
    config.models.roles.writer.routes[0].provider = 'missing';
    expect(() => parseModelRoutingConfig(config)).toThrow(/unknown provider/i);
  });

  it('rejects a decision route in a language role', () => {
    const config = valid();
    config.models.roles.writer.kind = 'decision';
    expect(() => parseModelRoutingConfig(config)).toThrow();
  });

  it('rejects an empty route list', () => {
    const config = valid();
    config.models.roles.writer.routes = [];
    expect(() => parseModelRoutingConfig(config)).toThrow();
  });
});
