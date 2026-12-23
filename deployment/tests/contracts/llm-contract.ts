/**
 * Tier 2: live contract for the configured model routes.
 *
 * Drives the app's real config store, dynamic provider loader, structured
 * script model and gate decision client. The previous LLM probe was deleted
 * with the old LlmService, so this restores the provider-fidelity check for
 * the config-driven router. Run through run-contract-tests.sh from the repo
 * root: it sources .env and sets the process cwd so relative MODEL_CONFIG_PATH
 * matches the app.
 */
import { z } from 'zod';
import { ModelConfigStore } from '../../../src/infrastructure/llm/model-config-store';
import { ModelProviderLoader } from '../../../src/infrastructure/llm/model-provider-loader';
import { AiSdkScriptModel } from '../../../src/infrastructure/llm/ai-sdk-script-model';
import { AiSdkGateDecisionClient } from '../../../src/infrastructure/decisions/ai-sdk-gate-decision.client';

let failures = 0;
let passes = 0;
const check = (held: boolean, message: string): void => {
  if (held) {
    passes++;
    console.log(`  OK   - ${message}`);
  } else {
    failures++;
    console.log(`  FAIL - ${message}`);
  }
};

async function main(): Promise<void> {
  const configService = { get: (key: string) => process.env[key] } as never;
  const loader = new ModelProviderLoader(new ModelConfigStore(configService));
  const writer = new AiSdkScriptModel(loader);
  const gate = new AiSdkGateDecisionClient(loader);

  const writerCandidates = await loader.candidatesFor('writer');
  const reviewerCandidates = await loader.candidatesFor('reviewer');
  const gateCandidates = await loader.candidatesFor('story_gate');
  check(writerCandidates.length > 0, `writer routes: ${writerCandidates.length} configured candidate(s)`);
  check(reviewerCandidates.length > 0, `reviewer routes: ${reviewerCandidates.length} configured candidate(s)`);
  check(gateCandidates.length > 0, `story_gate routes: ${gateCandidates.length} configured candidate(s)`);
  for (const [role, candidates] of [['writer', writerCandidates], ['reviewer', reviewerCandidates], ['story_gate', gateCandidates]] as const) {
    if (candidates[0]) console.log(`  .. ${role}: ${candidates[0].providerId}/${candidates[0].modelId}`);
  }
  if (writerCandidates.length === 0 || reviewerCandidates.length === 0 || gateCandidates.length === 0) {
    throw new Error('model config did not resolve candidates for every role');
  }

  const replySchema = z.object({ ok: z.boolean(), word: z.string().min(1) });
  for (const role of ['writer', 'reviewer'] as const) {
    const reply = await writer.generateStructured({
      role,
      systemPrompt: 'Return only JSON matching the schema. Do not add prose.',
      prompt: 'Return ok=true and word="yes".',
      schema: replySchema,
    });
    check(reply.value.ok === true && reply.value.word.length > 0, `${role} returned a schema-valid structured answer`);
    check(reply.usage.totalTokens > 0, `${role} returned token usage (${reply.usage.totalTokens} tokens)`);
  }

  const probability = await gate.decide({
    state: 'A local man says his cat learned to open doors. It is a light story with a few comment jokes and no larger stakes.',
    questions: {
      good_seed: {
        type: 'noul',
        instructions: 'Is this a promising seed for a call-in about everyday animal antics?',
        criteria: {
          true: 'A relatable, specific story with room for listeners to add context.',
          false: 'Not clearly interesting or lacks enough detail.',
        },
      },
    },
  });
  check(Number.isFinite(probability) && probability >= 0 && probability <= 1, `story_gate returned a valid probability (${probability})`);

  console.log(`\ncontract probes: ${passes} passed, ${failures} failed`);
  process.exitCode = failures === 0 ? 0 : 1;
}

void main().catch((error: unknown) => {
  console.log(`  FAIL: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
