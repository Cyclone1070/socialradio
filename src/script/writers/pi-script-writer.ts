import type { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type {
  PiAgentRuntime,
  PiAgentSession,
  PiAgentStructuredReply,
  PiStructuredAnswerSpec,
} from '../../infrastructure/pi/pi-agent-runtime';
import type { ScriptRequest } from '../types/script.types';
import {
  writerOutlineSchema,
  writerScriptSchema,
} from '../types/script.schema';
import type {
  WriterOutlineReply,
  WriterScriptReply,
} from '../types/script.schema';
import type { ModelImageInput } from '../../infrastructure/llm/model-image-input';
import { resolvePiModelConfig } from '../pi-model-config';
import { writerPromptVersionFor, WRITER_SYSTEM_PROMPT } from './writer-prompts';

const writerScriptAnswerSpec: PiStructuredAnswerSpec<WriterScriptReply> = {
  jsonSchema: z.toJSONSchema(writerScriptSchema),
  parse: (value) => writerScriptSchema.parse(value),
};

const writerOutlineAnswerSpec: PiStructuredAnswerSpec<WriterOutlineReply> = {
  jsonSchema: z.toJSONSchema(writerOutlineSchema),
  parse: (value) => writerOutlineSchema.parse(value),
};

export class PiWriterAgent {
  readonly supportsImages: boolean;

  constructor(
    private readonly session: PiAgentSession,
    readonly systemPrompt: string,
    readonly promptVersion: string,
    readonly provider: string,
    readonly model: string,
  ) {
    this.supportsImages = session.supportsImages === true;
  }

  promptScript(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentStructuredReply<WriterScriptReply>> {
    return images?.length
      ? this.session.promptStructured(input, writerScriptAnswerSpec, images)
      : this.session.promptStructured(input, writerScriptAnswerSpec);
  }

  promptOutline(
    input: string,
    images?: readonly ModelImageInput[],
  ): Promise<PiAgentStructuredReply<WriterOutlineReply>> {
    return images?.length
      ? this.session.promptStructured(input, writerOutlineAnswerSpec, images)
      : this.session.promptStructured(input, writerOutlineAnswerSpec);
  }
}

/** Opens a fresh writer Agent for one prompt. */
export class PiScriptWriter {
  constructor(
    private readonly runtime: PiAgentRuntime,
    private readonly config: ConfigService,
  ) {}

  open(request: ScriptRequest): PiWriterAgent {
    const { provider, model, baseUrl } = resolvePiModelConfig(
      this.config,
      'writer',
    );
    const session = this.runtime.openSession({
      systemPrompt: WRITER_SYSTEM_PROMPT,
      provider,
      model,
      ...(baseUrl ? { baseUrl } : {}),
    });
    return new PiWriterAgent(
      session,
      WRITER_SYSTEM_PROMPT,
      writerPromptVersionFor(request.slot.kind),
      provider,
      model,
    );
  }
}
