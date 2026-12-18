import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateText,
  NoObjectGeneratedError,
  Output,
  streamText,
  LanguageModel,
} from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ZodType } from 'zod';
import type { ModelImageInput } from './model-image-input';

export class StructuredGenerationError extends Error {
  constructor(
    message: string,
    readonly rejectedText: string | undefined,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'StructuredGenerationError';
  }
}

@Injectable()
export class LlmService {
  constructor(
    private readonly configService: ConfigService,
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

  private getMultimodalLanguageModel(): LanguageModel {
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
    const modelName = this.setting('MODEL');
    if (!modelName) {
      throw new Error(this.missingSettingMessage('LLM model name', 'MODEL'));
    }
    const provider = createOpenAICompatible({
      name: 'gate-decision',
      apiKey,
      baseURL: baseUrl,
    });
    return provider(modelName);
  }

  private getLanguageModel(): LanguageModel {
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

    const modelName = this.setting('MODEL');
    if (!modelName) {
      throw new Error(this.missingSettingMessage('LLM model name', 'MODEL'));
    }

    const deepseek = createDeepSeek({
      apiKey,
      baseURL: baseUrl,
    });
    return deepseek(modelName);
  }

  async generateStructured<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T>,
    images: readonly ModelImageInput[] = [],
  ): Promise<T> {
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
            ? this.getMultimodalLanguageModel()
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

      return result.output;
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) {
        throw new StructuredGenerationError(error.message, error.text, error);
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
