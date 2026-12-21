import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  BASE_VOICE_IDS,
  SPEECH_FX_CHAINS,
  type RenderVoice,
  type VoiceId,
} from './speech-renderer';
import { TURN_PACES, TURN_STYLES, type TurnDelivery } from './types';

export interface VoiceProfile {
  id: VoiceId;
  recipe: RenderVoice;
  defaultDelivery?: TurnDelivery;
}

export type VoiceAssignment =
  | { kind: 'fixed'; voiceId: VoiceId }
  | { kind: 'rotating'; pool: readonly VoiceId[] };

export interface VoiceCatalogSnapshot {
  version: string;
  assignments: Readonly<Record<string, VoiceAssignment>>;
  voices: readonly VoiceProfile[];
}

const deliverySchema = z
  .object({
    style: z.enum(TURN_STYLES),
    pace: z.enum(TURN_PACES).optional(),
  })
  .strict();

const referenceSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9_-]+$/, 'reference id must be a safe file name'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

const renderVoiceSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('direct'),
      performer: z.enum(BASE_VOICE_IDS),
    })
    .strict(),
  z
    .object({
      kind: z.literal('derived'),
      performer: z.enum(BASE_VOICE_IDS),
      target: z.enum(BASE_VOICE_IDS),
      reference: referenceSchema,
      fxChain: z.enum(SPEECH_FX_CHAINS),
      tau: z.literal(0.3),
    })
    .strict(),
]);

const profileSchema = z
  .object({
    id: z.string().trim().min(1),
    recipe: renderVoiceSchema,
    defaultDelivery: deliverySchema.optional(),
  })
  .strict();

const assignmentSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('fixed'), voiceId: z.string().trim().min(1) })
    .strict(),
  z
    .object({
      kind: z.literal('rotating'),
      pool: z.array(z.string().trim().min(1)).min(1),
    })
    .strict(),
]);

const catalogSchema = z
  .object({
    version: z.string().trim().min(1),
    assignments: z.record(z.string().trim().min(1), assignmentSchema),
    voices: z.array(profileSchema).min(1),
  })
  .strict()
  .superRefine((catalog, ctx) => {
    const voiceIds = new Set<string>();
    for (const [index, voice] of catalog.voices.entries()) {
      if (voiceIds.has(voice.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['voices', index, 'id'],
          message: `duplicate voice id "${voice.id}"`,
        });
      }
      voiceIds.add(voice.id);
      if (
        voice.recipe.kind === 'derived' &&
        voice.recipe.performer === voice.recipe.target
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['voices', index, 'recipe'],
          message:
            'a derived voice must use a performer different from its target',
        });
      }
    }

    const used = new Set<string>();
    for (const [speaker, assignment] of Object.entries(catalog.assignments)) {
      const voiceIdsForAssignment =
        assignment.kind === 'fixed' ? [assignment.voiceId] : assignment.pool;
      for (const voiceId of voiceIdsForAssignment) {
        used.add(voiceId);
        if (!voiceIds.has(voiceId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['assignments', speaker],
            message: `unknown voice id "${voiceId}"`,
          });
        }
      }
      if (
        assignment.kind === 'rotating' &&
        new Set(assignment.pool).size !== assignment.pool.length
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assignments', speaker, 'pool'],
          message: 'a rotation pool must not repeat a voice id',
        });
      }
    }

    for (const [index, voice] of catalog.voices.entries()) {
      if (!used.has(voice.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['voices', index, 'id'],
          message: `voice id "${voice.id}" has no assignment`,
        });
      }
    }
  });

/** The path works both from src (ts-jest) and from dist (built server). */
export function defaultVoiceCatalogPath(): string {
  return join(__dirname, '..', 'catalog', 'voice-catalog.json');
}

export function parseVoiceCatalog(input: unknown): VoiceCatalogSnapshot {
  return catalogSchema.parse(input);
}

export function loadVoiceCatalog(
  filePath = defaultVoiceCatalogPath(),
): VoiceCatalogSnapshot {
  return parseVoiceCatalog(
    JSON.parse(readFileSync(filePath, 'utf8')) as unknown,
  );
}

export function voiceProfileFor(
  catalog: VoiceCatalogSnapshot,
  voiceId: VoiceId,
): VoiceProfile {
  const profile = catalog.voices.find((voice) => voice.id === voiceId);
  if (!profile) throw new Error(`Voice "${voiceId}" is not in the catalogue`);
  return profile;
}
