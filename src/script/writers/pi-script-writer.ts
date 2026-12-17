import type { ConfigService } from '@nestjs/config';
import type {
  PiAgentReply,
  PiAgentRuntime,
  PiAgentSession,
} from '../../infrastructure/pi/pi-agent-runtime';
import type { ScriptRequest } from '../types/script.types';
import { resolvePiModelConfig } from '../pi-model-config';
import {
  writerPromptVersionFor,
  writerSystemPromptFor,
} from './writer-prompts';

export class PiWriterAgent {
  constructor(
    private readonly session: PiAgentSession,
    readonly systemPrompt: string,
    readonly promptVersion: string,
    readonly provider: string,
    readonly model: string,
  ) {}

  prompt(input: string): Promise<PiAgentReply> {
    return this.session.prompt(input);
  }
}

/**
 * Opens the one writer Agent for a slot attempt. The session is tool-less
 * because PiAgentRuntime always builds agents with tools: [].
 */
export class PiScriptWriter {
  constructor(
    private readonly runtime: PiAgentRuntime,
    private readonly config: ConfigService,
  ) {}

  open(request: ScriptRequest): PiWriterAgent {
    const { provider, model } = resolvePiModelConfig(this.config, 'writer');
    const systemPrompt = writerSystemPromptFor(request.slot.kind);
    const promptVersion = writerPromptVersionFor(request.slot.kind);
    const session = this.runtime.openSession({
      systemPrompt,
      provider,
      model,
    });
    return new PiWriterAgent(
      session,
      systemPrompt,
      promptVersion,
      provider,
      model,
    );
  }
}
