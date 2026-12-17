import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  generateText,
  NoObjectGeneratedError,
  Output,
  streamText,
  LanguageModel,
} from 'ai';
import { createDeepSeek } from '@ai-sdk/deepseek';
import type { ZodType } from 'zod';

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
  constructor(private readonly configService: ConfigService) {}

  private getLanguageModel(): LanguageModel {
    const apiKey = this.configService.get<string>('LLM_API_KEY');
    if (!apiKey) {
      throw new Error('LLM API key is not configured (set LLM_API_KEY)');
    }

    const rawBaseUrl = this.configService.get<string>('LLM_BASE_URL');
    if (!rawBaseUrl) {
      throw new Error('LLM base URL is not configured (set LLM_BASE_URL)');
    }
    const baseUrl = rawBaseUrl.endsWith('/')
      ? rawBaseUrl.slice(0, -1)
      : rawBaseUrl;

    const modelName = this.configService.get<string>('LLM_MODEL');
    if (!modelName) {
      throw new Error('LLM model name is not configured (set LLM_MODEL)');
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
  ): Promise<T> {
    try {
      const result = await generateText({
        model: this.getLanguageModel(),
        system: systemPrompt,
        prompt: userPrompt,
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
