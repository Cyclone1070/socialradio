import { Injectable } from '@nestjs/common';
import { createDeepSeek } from '@ai-sdk/deepseek';
import type { LanguageModel } from 'ai';
import type { LlmProvider, LlmProviderConnection } from './llm-provider';

export const DEEPSEEK_VISION_MODELS = ['deepseek-v4-flash-vision-exp'] as const;

export function isDeepSeekVisionModel(modelName: string): boolean {
  return (DEEPSEEK_VISION_MODELS as readonly string[]).includes(modelName);
}

@Injectable()
export class DeepSeekLlmProvider implements LlmProvider {
  readonly id = 'deepseek';

  createLanguageModel({
    apiKey,
    baseURL,
    model,
  }: LlmProviderConnection): LanguageModel {
    return createDeepSeek({ apiKey, baseURL })(model);
  }

  supportsVision(model: string): boolean {
    return isDeepSeekVisionModel(model);
  }
}
