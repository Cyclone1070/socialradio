import { Injectable } from '@nestjs/common';
import {
  generateText,
  NoObjectGeneratedError,
  Output,
  type LanguageModelUsage,
} from 'ai';
import { ModelProviderLoader } from './model-provider-loader';
import { runModelFallback, type ModelCandidate } from './model-fallback';
import {
  ScriptModel,
  ScriptModelFormatError,
  type ScriptModelReply,
  type ScriptModelRequest,
  type ScriptModelRole,
  type ScriptModelUsage,
} from './script-model';

function usageOf(usage: LanguageModelUsage | undefined): ScriptModelUsage {
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  return {
    inputTokens,
    outputTokens,
    totalTokens: usage?.totalTokens ?? inputTokens + outputTokens,
  };
}

/**
 * The structured model boundary. A role's routes come from config/config.json;
 * any provider failure moves to the next candidate. A schema-invalid answer is
 * terminal for this call and goes back to the orchestrator's repair loop.
 */
@Injectable()
export class AiSdkScriptModel extends ScriptModel {
  constructor(private readonly candidates: ModelProviderLoader) {
    super();
  }

  supportsImages(role: ScriptModelRole): boolean {
    return this.candidates.supportsImages(role);
  }

  async generateStructured<T>(
    request: ScriptModelRequest<T>,
  ): Promise<ScriptModelReply<T>> {
    const candidates = await this.candidates.candidatesFor(request.role);
    const usable =
      request.images && request.images.length > 0
        ? candidates.filter((candidate) => candidate.vision)
        : candidates;
    if (request.images && request.images.length > 0 && usable.length === 0) {
      throw new Error(
        `No vision-capable model route is configured for ${request.role}`,
      );
    }

    return runModelFallback(
      usable,
      (candidate) => this.generateWithCandidate(candidate, request),
      (error) => error instanceof ScriptModelFormatError,
    );
  }

  private async generateWithCandidate<T>(
    candidate: ModelCandidate,
    request: ScriptModelRequest<T>,
  ): Promise<ScriptModelReply<T>> {
    const images = request.images ?? [];
    const content =
      images.length > 0
        ? {
            messages: [
              {
                role: 'user' as const,
                content: [
                  { type: 'text' as const, text: request.prompt },
                  ...images.map((image) => ({
                    type: 'image' as const,
                    image: Buffer.from(image.dataBase64, 'base64'),
                    mediaType: image.mediaType,
                  })),
                ],
              },
            ],
          }
        : { prompt: request.prompt };

    let result;
    try {
      result = await generateText({
        model: candidate.model as Parameters<typeof generateText>[0]['model'],
        system: request.systemPrompt,
        ...content,
        output: Output.object({ schema: request.schema }),
        maxRetries: 0,
        timeout: { firstChunkMs: 30000, chunkMs: 15000, totalMs: 300000 },
      });
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error)) {
        throw new ScriptModelFormatError(error.message, {
          cause: error,
          usage: usageOf(error.usage),
          rejectedText: error.text,
        });
      }
      throw error;
    }

    return { value: result.output, usage: usageOf(result.usage) };
  }
}
