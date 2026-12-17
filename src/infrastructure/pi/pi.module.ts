import { Module } from '@nestjs/common';
import type { Models } from '@earendil-works/pi-ai';
import { PiAgentRuntime } from './pi-agent-runtime';
import { PI_MODELS } from './pi.tokens';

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
    PiAgentRuntime,
  ],
  exports: [PiAgentRuntime],
})
export class PiModule {}
