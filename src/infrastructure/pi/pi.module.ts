import { Module } from '@nestjs/common';
import type { Models } from '@earendil-works/pi-ai';
import { PiAgentRuntime, type PiAgentClass } from './pi-agent-runtime';
import { PI_AGENT_CLASS, PI_MODELS } from './pi.tokens';

@Module({
  providers: [
    {
      provide: PI_MODELS,
      useFactory: async (): Promise<Models> => {
        const { builtinModels } =
          await import('@earendil-works/pi-ai/providers/all');
        return builtinModels();
      },
    },
    {
      provide: PI_AGENT_CLASS,
      // The agent package is ESM-only while the Nest build emits CommonJS.
      // Loading it with a real dynamic import keeps the compiled app bootable.
      useFactory: async (): Promise<PiAgentClass> => {
        const { Agent } = await import('@earendil-works/pi-agent-core');
        return Agent;
      },
    },
    PiAgentRuntime,
  ],
  exports: [PiAgentRuntime],
})
export class PiModule {}
