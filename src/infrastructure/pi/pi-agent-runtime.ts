import { Inject, Injectable } from '@nestjs/common';
import type { Agent } from '@earendil-works/pi-agent-core';
import type {
  AssistantMessage,
  Message,
  Models,
  StopReason,
  TextContent,
  Usage,
} from '@earendil-works/pi-ai';
import { PI_AGENT_CLASS, PI_MODELS } from './pi.tokens';
import type { ModelImageInput } from '../llm/model-image-input';

export type PiAgentClass = typeof Agent;

export class PiAgentError extends Error {
  constructor(
    message: string,
    readonly stopReason?: StopReason,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'PiAgentError';
  }
}

export interface PiAgentSessionOptions {
  systemPrompt: string;
  provider: string;
  model: string;
  /**
   * Optional base URL override for the selected builtin model. The provider's
   * own auth still applies; only the HTTP endpoint changes.
   */
  baseUrl?: string;
}

export interface PiAgentReply {
  text: string;
  usage: Usage;
  stopReason: StopReason;
}

export interface PiAgentSession {
  readonly supportsImages: boolean;
  prompt(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentReply>;
}

function lastAssistantMessage(
  messages: readonly Message[],
): AssistantMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'assistant') return message;
  }
  return undefined;
}

function visibleText(message: AssistantMessage): string {
  return message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

@Injectable()
export class PiAgentRuntime {
  constructor(
    @Inject(PI_MODELS) private readonly models: Models,
    @Inject(PI_AGENT_CLASS) private readonly AgentClass: PiAgentClass,
  ) {}

  openSession(options: PiAgentSessionOptions): PiAgentSession {
    const baseModel = this.models.getModel(options.provider, options.model);
    if (!baseModel) {
      throw new PiAgentError(
        `Pi model not found: ${options.provider}/${options.model}`,
      );
    }
    let model = baseModel;
    if (options.baseUrl !== undefined) {
      const baseUrl = normalizeBaseUrl(options.baseUrl);
      if (!baseUrl) {
        throw new PiAgentError('Pi base URL must not be empty');
      }
      // The builtin model carries its provider's public endpoint. Overriding
      // baseUrl on the model keeps the builtin provider, API, auth and model
      // metadata intact while pointing requests at a compatible endpoint.
      model = { ...baseModel, baseUrl };
    }

    const agent = new this.AgentClass({
      initialState: {
        systemPrompt: options.systemPrompt,
        model,
        tools: [],
      },
      streamFn: this.models.streamSimple.bind(this.models),
    });

    const supportsImages = model.input.includes('image');
    return {
      supportsImages,
      prompt: async (input, images = []) => {
        if (images.length > 0 && !supportsImages) {
          throw new PiAgentError(
            `Pi model does not accept image input: ${options.provider}/${options.model}`,
          );
        }
        if (images.length > 0) {
          await agent.prompt(
            input,
            images.map((image) => ({
              type: 'image' as const,
              data: image.dataBase64,
              mimeType: image.mediaType,
            })),
          );
        } else {
          await agent.prompt(input);
        }
        const message = lastAssistantMessage(agent.state.messages);
        if (!message) {
          throw new PiAgentError('Pi agent returned no assistant message');
        }
        if (
          message.stopReason === 'error' ||
          message.stopReason === 'aborted'
        ) {
          throw new PiAgentError(
            message.errorMessage ??
              `Pi agent stopped with ${message.stopReason}`,
            message.stopReason,
          );
        }
        return {
          text: visibleText(message),
          usage: message.usage,
          stopReason: message.stopReason,
        };
      },
    };
  }
}
