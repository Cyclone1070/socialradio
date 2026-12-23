import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  parseModelRoutingConfig,
  type ModelRoutingConfig,
} from './model-routes.config';

/**
 * The one root config file. It is read on every load so a bind-mounted file can
 * change without rebuilding the image or restarting the process. The last
 * valid snapshot is kept when a live edit is malformed.
 */
export const DEFAULT_MODEL_CONFIG_PATH = 'config/config.json';

@Injectable()
export class ModelConfigStore {
  private readonly logger = new Logger(ModelConfigStore.name);
  private lastValid?: { path: string; config: ModelRoutingConfig };

  constructor(private readonly configService: ConfigService) {}

  load(): ModelRoutingConfig {
    const configured = this.configService
      .get<string>('MODEL_CONFIG_PATH')
      ?.trim();
    const file = resolve(configured || DEFAULT_MODEL_CONFIG_PATH);
    try {
      const raw = readFileSync(file, 'utf8');
      const config = parseModelRoutingConfig(JSON.parse(raw));
      this.lastValid = { path: file, config };
      return config;
    } catch (error) {
      if (this.lastValid?.path === file) {
        this.logger.warn(
          `Invalid model config at ${file}; keeping the previous valid config: ${error instanceof Error ? error.message : String(error)}`,
        );
        return this.lastValid.config;
      }
      throw error;
    }
  }
}
