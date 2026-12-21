import type { ZodType } from 'zod';
import type { ModelImageInput } from './model-image-input';

export type ScriptModelRole = 'writer' | 'reviewer';

/** Token counts are enough for the script loop's budget; vendor details stay below this port. */
export interface ScriptModelUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ScriptModelRequest<T> {
  role: ScriptModelRole;
  systemPrompt: string;
  prompt: string;
  schema: ZodType<T>;
  images?: readonly ModelImageInput[];
}

export interface ScriptModelReply<T> {
  value: T;
  usage: ScriptModelUsage;
}

/** The model answered, but not with a value that matched the requested schema. */
export class ScriptModelFormatError extends Error {
  readonly usage?: ScriptModelUsage;
  readonly rejectedText?: string;

  constructor(
    message: string,
    options?: {
      cause?: unknown;
      usage?: ScriptModelUsage;
      rejectedText?: string;
    },
  ) {
    super(
      message,
      options?.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'ScriptModelFormatError';
    this.usage = options?.usage;
    this.rejectedText = options?.rejectedText;
  }
}

/**
 * The structured model boundary owned by the script slice. It knows roles,
 * prompts, schemas and images, not a model vendor or SDK. A fresh answer for
 * each request; the loop owns any retries and the review policy.
 */
export abstract class ScriptModel {
  abstract supportsImages(role: ScriptModelRole): boolean;
  abstract generateStructured<T>(
    request: ScriptModelRequest<T>,
  ): Promise<ScriptModelReply<T>>;
}
