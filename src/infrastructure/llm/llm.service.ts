import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateText,
  NoObjectGeneratedError,
  Output,
  streamText,
  type LanguageModel,
  type LanguageModelUsage,
} from 'ai';
import type { ZodType } from 'zod';
import type { ModelImageInput } from './model-image-input';
import {
  DEFAULT_LLM_PROVIDER,
  type LlmProvider,
  LlmProviderRegistry,
} from './llm-provider';

/** Provider-neutral token counts kept with a structured result. */
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface StructuredGeneration<T> {
  value: T;
  usage: LlmUsage;
}

function llmUsage(usage: LanguageModelUsage | undefined): LlmUsage {
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: usage?.totalTokens ?? inputTokens + outputTokens,
  };
}

export class StructuredGenerationError extends Error {
  constructor(
    message: string,
    readonly rejectedText: string | undefined,
    cause?: unknown,
    readonly usage?: LlmUsage,
  ) {
    super(message, { cause });
    this.name = 'StructuredGenerationError';
  }
}

@Injectable()
export class LlmService {
  constructor(
    private readonly configService: ConfigService,
    private readonly providerRegistry: LlmProviderRegistry,
    @Optional() private readonly envPrefix: string = 'LLM',
    @Optional() private readonly fallbackPrefix?: string,
  ) {}

  private setting(suffix: string): string | undefined {
    const primary = this.configService.get<string>(
      `${this.envPrefix}_${suffix}`,
    );
    if (primary) return primary;
    if (!this.fallbackPrefix) return undefined;
    return this.configService.get<string>(`${this.fallbackPrefix}_${suffix}`);
  }

  private missingSettingMessage(label: string, suffix: string): string {
    const alternatives = this.fallbackPrefix
      ? `${this.envPrefix}_${suffix} or ${this.fallbackPrefix}_${suffix}`
      : `${this.envPrefix}_${suffix}`;
    return `${label} is not configured (set ${alternatives})`;
  }

  private getProvider(): LlmProvider {
    const providerId =
      (this.setting('PROVIDER') ?? '').trim() || DEFAULT_LLM_PROVIDER;
    return this.providerRegistry.get(providerId);
  }

  private getLanguageModelFor(
    modelSuffix: 'MODEL' | 'VISION_MODEL',
    label: 'LLM model name' | 'LLM vision model name',
  ): LanguageModel {
    const provider = this.getProvider();
    const apiKey = this.setting('API_KEY');
    if (!apiKey) {
      throw new Error(this.missingSettingMessage('LLM API key', 'API_KEY'));
    }
    const rawBaseUrl = this.setting('BASE_URL');
    if (!rawBaseUrl) {
      throw new Error(this.missingSettingMessage('LLM base URL', 'BASE_URL'));
    }
    const baseUrl = rawBaseUrl.endsWith('/')
      ? rawBaseUrl.slice(0, -1)
      : rawBaseUrl;
    const modelName = this.setting(modelSuffix)?.trim();
    if (!modelName) {
      throw new Error(this.missingSettingMessage(label, modelSuffix));
    }
    if (modelSuffix === 'VISION_MODEL' && !provider.supportsVision(modelName)) {
      throw new Error(
        `LLM vision model "${modelName}" is not a vision-capable model for provider "${provider.id}"`,
      );
    }
    return provider.createLanguageModel({
      apiKey,
      baseURL: baseUrl,
      model: modelName,
    });
  }

  private getLanguageModel(): LanguageModel {
    return this.getLanguageModelFor('MODEL', 'LLM model name');
  }

  private getVisionLanguageModel(): LanguageModel {
    // Image input has its own explicit setting: the normal text model is
    // usually not vision-capable. The allowlist mirrors DeepSeek's published
    // model capability matrix and is checked before any image is attached.
    return this.getLanguageModelFor('VISION_MODEL', 'LLM vision model name');
  }

  /** Whether this role has an explicit vision-model setting to use for images. */
  hasVisionModel(): boolean {
    return (this.setting('VISION_MODEL')?.trim() ?? '') !== '';
  }

  async generateStructured<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T>,
    images: readonly ModelImageInput[] = [],
  ): Promise<T> {
    const result = await this.generateStructuredWithUsage(
      systemPrompt,
      userPrompt,
      schema,
      images,
    );
    return result.value;
  }

  async generateStructuredWithUsage<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T>,
    images: readonly ModelImageInput[] = [],
  ): Promise<StructuredGeneration<T>> {
    try {
      const content =
        images.length > 0
          ? {
              messages: [
                {
                  role: 'user' as const,
                  content: [
                    { type: 'text' as const, text: userPrompt },
                    ...images.map((image) => ({
                      type: 'image' as const,
                      image: Buffer.from(image.dataBase64, 'base64'),
                      mediaType: image.mediaType,
                    })),
                  ],
                },
              ],
            }
          : { prompt: userPrompt };
      const result = await generateText({
        model:
          images.length > 0
            ? this.getVisionLanguageModel()
            : this.getLanguageModel(),
        system: systemPrompt,
        ...content,
        output: Output.object({ schema }),
        timeout: {
          firstChunkMs: 30000,
          chunkMs: 15000,
          totalMs: 300000,
        },
      });

      return { value: result.output, usage: llmUsage(result.usage) };
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) {
        throw new StructuredGenerationError(
          error.message,
          error.text,
          error,
          llmUsage(error.usage),
        );
      }
      throw error;
    }
  }

  async generateText(
    systemPrompt: string,
    userPrompt: string,
  ): Promise<string> {
    const failure: { error?: unknown } = {};
    const result = streamText({
      model: this.getLanguageModel(),
      system: systemPrompt,
      prompt: userPrompt,
      onError: ({ error }) => {
        failure.error = error;
      },
      timeout: {
        firstChunkMs: 30000,
        chunkMs: 15000,
        totalMs: 300000,
      },
    });

    let fullText = '';
    for await (const chunk of result.textStream) {
      fullText += chunk;
    }

    // The AI SDK reports provider failures through onError and still ends the
    // stream. Without this, a retired model returns an empty string, which
    // reaches the pipeline as a zero-character script.
    if (failure.error) {
      throw failure.error instanceof Error
        ? failure.error
        : new Error('LLM provider stream failed');
    }

    return fullText;
  }
}
