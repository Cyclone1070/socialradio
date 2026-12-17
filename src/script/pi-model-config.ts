import type { ConfigService } from '@nestjs/config';

export type PiAgentRole = 'writer' | 'reviewer';

export interface PiModelConfig {
  provider: string;
  model: string;
}

function setting(config: ConfigService, name: string): string | undefined {
  const value = config.get<string>(name);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolve the configured provider/model for a Pi agent role. There is no
 * silent default: a missing setting is a configuration error the caller can
 * see and fix.
 */
export function resolvePiModelConfig(
  config: ConfigService | undefined,
  role: PiAgentRole,
): PiModelConfig {
  const prefix = role === 'writer' ? 'PI_WRITER' : 'PI_REVIEWER';
  const label = role === 'writer' ? 'Pi writer' : 'Pi reviewer';
  if (!config) {
    throw new Error(
      `${label} provider is not configured (set ${prefix}_PROVIDER)`,
    );
  }
  const provider = setting(config, `${prefix}_PROVIDER`);
  if (!provider) {
    throw new Error(
      `${label} provider is not configured (set ${prefix}_PROVIDER)`,
    );
  }
  const model = setting(config, `${prefix}_MODEL`);
  if (!model) {
    throw new Error(`${label} model is not configured (set ${prefix}_MODEL)`);
  }
  return { provider, model };
}
