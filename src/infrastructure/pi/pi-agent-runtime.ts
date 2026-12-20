import { Inject, Injectable } from '@nestjs/common';
import type { Agent, AgentTool } from '@earendil-works/pi-agent-core';
import type {
  AssistantMessage,
  Message,
  Models,
  StopReason,
  TextContent,
  ToolCall,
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

export const PI_RESPONSE_TOOL_NAME = 'respond';

export interface PiStructuredAnswerSpec<T> {
  /** JSON Schema generated from the same Zod definition used to parse. */
  jsonSchema: Record<string, unknown>;
  parse(value: unknown): T;
}

export interface PiAgentStructuredReply<T> extends PiAgentReply {
  value: T;
}

/** The model did not produce exactly one valid respond call. This is not a provider outage. */
export class PiStructuredAnswerError extends Error {
  readonly usage?: Usage;
  readonly answerText?: string;

  constructor(
    message: string,
    options?: { cause?: unknown; usage?: Usage; answerText?: string },
  ) {
    super(message, { cause: options?.cause });
    this.name = 'PiStructuredAnswerError';
    this.usage = options?.usage;
    this.answerText = options?.answerText;
  }
}

export interface PiAgentSession {
  readonly supportsImages: boolean;
  prompt(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentReply>;
  promptStructured<T>(
    input: string,
    output: PiStructuredAnswerSpec<T>,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentStructuredReply<T>>;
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

function isToolCallBlock(
  block: AssistantMessage['content'][number],
): block is ToolCall {
  return block.type === 'toolCall';
}

function assistantMessagesIn(messages: readonly Message[]): AssistantMessage[] {
  return messages.filter(
    (message): message is AssistantMessage => message.role === 'assistant',
  );
}

export function sumUsage(messages: readonly AssistantMessage[]): Usage {
  const total: Usage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  for (const message of messages) {
    const usage = message.usage;
    total.input += usage.input;
    total.output += usage.output;
    total.cacheRead += usage.cacheRead;
    total.cacheWrite += usage.cacheWrite;
    total.totalTokens += usage.totalTokens;
    total.cost.input += usage.cost.input;
    total.cost.output += usage.cost.output;
    total.cost.cacheRead += usage.cost.cacheRead;
    total.cost.cacheWrite += usage.cost.cacheWrite;
    total.cost.total += usage.cost.total;
    if (usage.cost.totalFromProvider === true) {
      total.cost.totalFromProvider = true;
    }
    if (usage.cacheWrite1h !== undefined) {
      total.cacheWrite1h = (total.cacheWrite1h ?? 0) + usage.cacheWrite1h;
    }
    if (usage.reasoning !== undefined) {
      total.reasoning = (total.reasoning ?? 0) + usage.reasoning;
    }
    if (usage.imageOutput !== undefined) {
      total.imageOutput = (total.imageOutput ?? 0) + usage.imageOutput;
    }
  }
  return total;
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

    const streamFn = this.models.streamSimple.bind(this.models);
    const createAgent = (tools: AgentTool[] = []): Agent =>
      new this.AgentClass({
        initialState: {
          systemPrompt: options.systemPrompt,
          model,
          tools,
        },
        streamFn,
      });
    const agent = createAgent();

    const supportsImages = model.input.includes('image');
    const imageContent = (images: readonly ModelImageInput[]) =>
      images.map((image) => ({
        type: 'image' as const,
        data: image.dataBase64,
        mimeType: image.mediaType,
      }));

    const assertImagesAllowed = (images: readonly ModelImageInput[]): void => {
      if (images.length > 0 && !supportsImages) {
        throw new PiAgentError(
          `Pi model does not accept image input: ${options.provider}/${options.model}`,
        );
      }
    };

    const succeedOrThrowForStop = (message: AssistantMessage): void => {
      if (message.stopReason === 'error' || message.stopReason === 'aborted') {
        throw new PiAgentError(
          message.errorMessage ?? `Pi agent stopped with ${message.stopReason}`,
          message.stopReason,
        );
      }
    };

    return {
      supportsImages,
      prompt: async (input, images = []) => {
        assertImagesAllowed(images);
        if (images.length > 0) {
          await agent.prompt(input, imageContent(images));
        } else {
          await agent.prompt(input);
        }
        const message = lastAssistantMessage(agent.state.messages);
        if (!message) {
          throw new PiAgentError('Pi agent returned no assistant message');
        }
        succeedOrThrowForStop(message);
        return {
          text: visibleText(message),
          usage: message.usage,
          stopReason: message.stopReason,
        };
      },
      promptStructured: async <T>(
        input: string,
        output: PiStructuredAnswerSpec<T>,
        images: readonly ModelImageInput[] = [],
      ) => {
        assertImagesAllowed(images);
        let capturedArgs: unknown;
        let captured = false;
        const respondTool: AgentTool = {
          name: PI_RESPONSE_TOOL_NAME,
          label: 'Submit the structured answer',
          description:
            'Submit the complete answer in this tool call. Call it exactly once and do not write the answer as text.',
          parameters: output.jsonSchema,
          constrainedSampling: { type: 'json_schema', strict: 'prefer' },
          execute: (_id: string, args: unknown) => {
            capturedArgs = args;
            captured = true;
            return Promise.resolve({
              content: [{ type: 'text' as const, text: 'Answer received.' }],
              details: undefined,
              terminate: true,
            });
          },
        };
        const structuredAgent = createAgent([respondTool]);
        // A schema-invalid tool call still ends the batch with an error tool
        // result, after which the agent would otherwise request another model
        // turn automatically. End the run after this one assistant turn so a
        // bad structured reply is a format failure, not an unbounded retry.
        structuredAgent.finishTurn = () => ({ action: 'end' });
        const before = structuredAgent.state.messages.length;
        try {
          if (images.length > 0) {
            await structuredAgent.prompt(input, imageContent(images));
          } else {
            await structuredAgent.prompt(input);
          }
        } catch (error) {
          const after = structuredAgent.state.messages.slice(before);
          const recovered = assistantMessagesIn(after);
          const hadToolCall = recovered.some((message) =>
            message.content.some(isToolCallBlock),
          );
          if (hadToolCall) {
            throw new PiStructuredAnswerError(
              `Pi structured answer did not pass the response schema validation: ${
                error instanceof Error ? error.message : String(error)
              }`,
              {
                cause: error,
                usage: recovered.length > 0 ? sumUsage(recovered) : undefined,
                answerText: recovered.map(visibleText).join('\n'),
              },
            );
          }
          throw error;
        }
        const after = structuredAgent.state.messages.slice(before);
        const assistantMessages = assistantMessagesIn(after);
        if (assistantMessages.length === 0) {
          throw new PiAgentError('Pi agent returned no assistant message');
        }
        const structuredUsage = sumUsage(assistantMessages);
        const answerText = assistantMessages.map(visibleText).join('\n');
        const calls = assistantMessages.flatMap((message) =>
          message.content.filter(isToolCallBlock),
        );
        const lastAssistantMessage =
          assistantMessages[assistantMessages.length - 1];
        const stopsInError =
          lastAssistantMessage.stopReason === 'error' ||
          lastAssistantMessage.stopReason === 'aborted';
        if (calls.length !== 1 || calls[0].name !== PI_RESPONSE_TOOL_NAME) {
          // A provider error with no tried call is an outage. If the agent
          // did try a call (usually a schema-invalid one), it is a format
          // failure, not an outage.
          if (stopsInError && calls.length === 0) {
            succeedOrThrowForStop(lastAssistantMessage);
          }
          throw new PiStructuredAnswerError(
            `Pi structured answer must contain exactly one "${PI_RESPONSE_TOOL_NAME}" call (got ${calls.length} call(s))`,
            { usage: structuredUsage, answerText },
          );
        }
        if (!captured) {
          throw new PiStructuredAnswerError(
            'Pi structured answer arguments were not captured',
            { usage: structuredUsage, answerText },
          );
        }
        let value: T;
        try {
          value = output.parse(capturedArgs);
        } catch (error) {
          throw new PiStructuredAnswerError(
            `Pi structured answer arguments do not match the response schema: ${
              error instanceof Error ? error.message : String(error)
            }`,
            { cause: error, usage: structuredUsage, answerText },
          );
        }
        if (stopsInError) succeedOrThrowForStop(lastAssistantMessage);
        return {
          text: visibleText(lastAssistantMessage),
          usage: structuredUsage,
          stopReason: lastAssistantMessage.stopReason,
          value,
        };
      },
    };
  }
}
