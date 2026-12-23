import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { ModelConfigStore } from './model-config-store';

function config(provider: string) {
  return {
    models: {
      providers: {
        p: { package: 'fake', create: 'createP' },
        q: { package: 'fake', create: 'createP' },
      },
      roles: {
        writer: { kind: 'language', routes: [{ provider, model: 'm' }] },
        reviewer: { kind: 'language', routes: [{ provider, model: 'm' }] },
        story_gate: { kind: 'decision', routes: [{ provider, model: 'd' }] },
      },
    },
  };
}

function storeFor(file: string): ModelConfigStore {
  return new ModelConfigStore({
    get: (key: string) => (key === 'MODEL_CONFIG_PATH' ? file : undefined),
  } as unknown as ConfigService);
}

describe('ModelConfigStore', () => {
  it('loads the configured JSON and reloads it after the file changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'socialradio-config-'));
    const file = join(dir, 'config.json');
    writeFileSync(file, JSON.stringify(config('p')));
    const store = storeFor(file);
    expect(store.load().models.roles.writer.routes[0].provider).toBe('p');

    writeFileSync(file, JSON.stringify(config('q')));
    expect(store.load().models.roles.writer.routes[0].provider).toBe('q');
  });

  it('keeps the last valid config when a live edit is invalid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'socialradio-config-'));
    const file = join(dir, 'config.json');
    writeFileSync(file, JSON.stringify(config('p')));
    const store = storeFor(file);
    store.load();
    writeFileSync(file, '{ broken');
    expect(store.load().models.roles.writer.routes[0].provider).toBe('p');
  });
});
