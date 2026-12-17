import { Inject, Injectable } from '@nestjs/common';
import { Agent } from '@earendil-works/pi-agent-core';
import type {
  AssistantMessage,
  Message,
  Models,
  StopReason,
  TextContent,
  Usage,
} from '@earendil-works/pi-ai';
import { PI_MODELS } from './pi.tokens';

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
}

export interface PiAgentReply {
  text: string;
  usage: Usage;
  stopReason: StopReason;
}

export interface PiAgentSession {
  prompt(input: string): Promise<PiAgentReply>;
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

@Injectable()
export class PiAgentRuntime {
  constructor(@Inject(PI_MODELS) private readonly models: Models) {}

  openSession(options: PiAgentSessionOptions): PiAgentSession {
    const model = this.models.getModel(options.provider, options.model);
    if (!model) {
      throw new PiAgentError(
        `Pi model not found: ${options.provider}/${options.model}`,
      );
    }

    const agent = new Agent({
      initialState: {
        systemPrompt: options.systemPrompt,
        model,
        tools: [],
      },
      streamFn: this.models.streamSimple.bind(this.models),
    });

    return {
      prompt: async (input) => {
        await agent.prompt(input);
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
