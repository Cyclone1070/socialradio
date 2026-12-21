import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmProviderRegistry } from './llm-provider';
import { LlmService, StructuredGenerationError } from './llm.service';
import {
  ScriptModel,
  ScriptModelFormatError,
  type ScriptModelReply,
  type ScriptModelRequest,
  type ScriptModelRole,
} from './script-model';

/**
 * Vercel AI SDK implementation of the script model boundary. Writer and
 * reviewer keep independent provider settings (WRITER_LLM_*, REVIEWER_LLM_*,
 * each falling back to LLM_*).
 */
@Injectable()
export class AiSdkScriptModel extends ScriptModel {
  private readonly services: Record<ScriptModelRole, LlmService>;

  constructor(
    configService: ConfigService,
    providerRegistry: LlmProviderRegistry,
  ) {
    super();
    this.services = {
      writer: new LlmService(
        configService,
        providerRegistry,
        'WRITER_LLM',
        'LLM',
      ),
      reviewer: new LlmService(
        configService,
        providerRegistry,
        'REVIEWER_LLM',
        'LLM',
      ),
    };
  }

  supportsImages(role: ScriptModelRole): boolean {
    return this.services[role].hasVisionModel();
  }

  async generateStructured<T>(
    request: ScriptModelRequest<T>,
  ): Promise<ScriptModelReply<T>> {
    try {
      const result = await this.services[
        request.role
      ].generateStructuredWithUsage(
        request.systemPrompt,
        request.prompt,
        request.schema,
        request.images ?? [],
      );
      return { value: result.value, usage: result.usage };
    } catch (error) {
      if (error instanceof StructuredGenerationError) {
        throw new ScriptModelFormatError(error.message, {
          cause: error,
          usage: error.usage,
          rejectedText: error.rejectedText,
        });
      }
      throw error;
    }
  }
}
