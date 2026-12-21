import { Inject, Injectable } from '@nestjs/common';
import type { LanguageModel } from 'ai';

export const LLM_PROVIDERS = Symbol('LLM_PROVIDERS');
export const DEFAULT_LLM_PROVIDER = 'deepseek';

/** Credentials and model name resolved for one role from its settings. */
export interface LlmProviderConnection {
  apiKey: string;
  baseURL: string;
  model: string;
}

/**
 * One vendor's SDK adapter. It owns its SDK import, connection shape and
 * vision capability allowlist. LlmService owns generation, timeouts and the
 * provider-neutral result/error types.
 */
export interface LlmProvider {
  readonly id: string;
  createLanguageModel(connection: LlmProviderConnection): LanguageModel;
  supportsVision(model: string): boolean;
}

@Injectable()
export class LlmProviderRegistry {
  private readonly byId = new Map<string, LlmProvider>();

  constructor(@Inject(LLM_PROVIDERS) providers: readonly LlmProvider[]) {
    for (const provider of providers) {
      const id = provider.id.trim().toLowerCase();
      if (!id) throw new Error('LLM provider id must not be empty');
      if (this.byId.has(id)) {
        throw new Error(`Duplicate LLM provider id "${id}"`);
      }
      this.byId.set(id, provider);
    }
  }

  get(providerId: string): LlmProvider {
    const id = providerId.trim().toLowerCase();
    const provider = this.byId.get(id);
    if (!provider) {
      throw new Error(
        `Unknown LLM provider "${providerId}" (registered: ${this.ids().join(', ') || 'none'})`,
      );
    }
    return provider;
  }

  ids(): readonly string[] {
    return [...this.byId.keys()];
  }
}
