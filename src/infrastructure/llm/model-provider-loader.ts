import { Injectable, Logger } from '@nestjs/common';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { LanguageModel } from 'ai';
import { ModelConfigStore } from './model-config-store';
import type { ModelCandidate } from './model-fallback';
import type { ModelRoleName, ModelRouteKind } from './model-routes.config';

export type ProviderModuleLoader = (
  specifier: string,
) => Promise<Record<string, unknown>>;

const jestRequire = createRequire(join(process.cwd(), 'package.json'));
const nativeImport: ProviderModuleLoader = async (specifier) => {
  try {
    return (await import(specifier)) as Record<string, unknown>;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG') {
      return jestRequire(specifier) as Record<string, unknown>;
    }
    throw error;
  }
};

function envSubstitute(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_whole, name: string) => {
      const replacement = env[name];
      if (replacement === undefined) {
        throw new Error(
          `Missing environment variable ${name} in provider options`,
        );
      }
      return replacement;
    });
  }
  if (Array.isArray(value))
    return value.map((item) => envSubstitute(item, env));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        envSubstitute(item, env),
      ]),
    );
  }
  return value;
}

/**
 * Turns a role's configured routes into runnable candidates. Provider packages
 * are imported by the package name in config; no vendor class is registered in
 * source. One candidate exists per configured key, in route/key order.
 */
@Injectable()
export class ModelProviderLoader {
  private readonly logger = new Logger(ModelProviderLoader.name);
  env: NodeJS.ProcessEnv = process.env;
  loadModule: ProviderModuleLoader = nativeImport;

  constructor(private readonly configStore: ModelConfigStore) {}

  supportsImages(role: ModelRoleName): boolean {
    return this.configStore
      .load()
      .models.roles[role].routes.some(
        (route) => route.capabilities?.vision === true,
      );
  }

  async candidatesFor(role: ModelRoleName): Promise<ModelCandidate[]> {
    const config = this.configStore.load();
    const roleConfig = config.models.roles[role];
    const candidates: ModelCandidate[] = [];

    for (const route of roleConfig.routes) {
      const provider = config.models.providers[route.provider];
      const apiKeyEnvs = provider.apiKeyEnvs ?? [undefined];
      for (const apiKeyEnv of apiKeyEnvs) {
        if (apiKeyEnv !== undefined && !this.env[apiKeyEnv]) continue;
        try {
          const candidate = await this.buildCandidate(
            role,
            roleConfig.kind,
            route.provider,
            route.model,
            provider,
            apiKeyEnv,
            route.capabilities?.vision === true,
          );
          candidates.push(candidate);
        } catch (error) {
          this.logger.warn(
            `Skipping model route ${route.provider}/${route.model}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    return candidates;
  }

  private async buildCandidate(
    role: ModelRoleName,
    kind: ModelRouteKind,
    providerId: string,
    modelId: string,
    provider: {
      package: string;
      create: string;
      options?: Record<string, unknown>;
    },
    apiKeyEnv: string | undefined,
    vision: boolean,
  ): Promise<ModelCandidate> {
    const loaded = await this.loadModule(provider.package);
    const create = loaded[provider.create];
    if (typeof create !== 'function') {
      throw new Error(
        `Provider package ${provider.package} does not export factory ${provider.create}`,
      );
    }
    const options = envSubstitute(provider.options ?? {}, this.env) as Record<
      string,
      unknown
    >;
    const factoryOptions =
      apiKeyEnv === undefined
        ? options
        : { ...options, apiKey: this.env[apiKeyEnv] };
    const providerInstance = (create as (options: unknown) => unknown)(
      factoryOptions,
    );

    if (kind === 'language') {
      if (
        providerInstance &&
        (typeof providerInstance === 'function' ||
          typeof providerInstance === 'object') &&
        typeof (providerInstance as { languageModel?: unknown })
          .languageModel === 'function'
      ) {
        return {
          role,
          kind,
          providerId,
          modelId,
          ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
          model: (
            providerInstance as { languageModel: (id: string) => LanguageModel }
          ).languageModel(modelId),
          vision,
        };
      }
      if (typeof providerInstance === 'function') {
        return {
          role,
          kind,
          providerId,
          modelId,
          ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
          model: (providerInstance as (id: string) => LanguageModel)(modelId),
          vision,
        };
      }
      throw new Error(
        `Provider ${providerId} did not return a language model provider`,
      );
    }

    const decisionModel = (providerInstance as { decisionModel?: unknown })
      ?.decisionModel;
    if (typeof decisionModel !== 'function') {
      throw new Error(`Provider ${providerId} does not expose decisionModel`);
    }
    return {
      role,
      kind,
      providerId,
      modelId,
      ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
      model: decisionModel.call(providerInstance, modelId),
      vision,
    };
  }
}
