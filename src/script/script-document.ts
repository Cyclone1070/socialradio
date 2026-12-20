import { z } from 'zod';
import {
  callInScriptSchema,
  newsScriptSchema,
  scriptSchema,
} from './types/script.schema';
import type { Script } from './types/script.schema';
import { describeScriptInvariantProblems } from './script-validator';

export const SCRIPT_DOCUMENT_VERSION = 2;

const callInDocumentSchema = z.strictObject({
  ...callInScriptSchema.shape,
  version: z.literal(SCRIPT_DOCUMENT_VERSION),
});
const newsDocumentSchema = z.strictObject({
  ...newsScriptSchema.shape,
  version: z.literal(SCRIPT_DOCUMENT_VERSION),
});

/** The same discriminated script union plus the document version. */
export const storedScriptSchema = z.discriminatedUnion('kind', [
  callInDocumentSchema,
  newsDocumentSchema,
]);
export type StoredScript = z.infer<typeof storedScriptSchema>;

export class InvalidStoredScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidStoredScriptError';
  }
}

function describeZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join('.') || 'script'}: ${issue.message}`)
    .join('; ');
}

/**
 * The only stored-script boundary. Shape is checked by storedScriptSchema;
 * request-independent invariants are the same pure rules construction uses
 * (cast, required speakers, tags, minimum turns, per-kind outline). Word
 * budget, credits and opening continuity need the original request and stay
 * at creation time.
 */
export function decodeStoredScript(value: unknown): StoredScript {
  const shape = storedScriptSchema.safeParse(value);
  if (!shape.success) {
    throw new InvalidStoredScriptError(
      `stored script does not match the document schema: ${describeZodIssues(shape.error)}`,
    );
  }
  const problems = describeScriptInvariantProblems(shape.data);
  if (problems.length > 0) {
    throw new InvalidStoredScriptError(
      `stored script fails its invariants: ${problems.join('; ')}`,
    );
  }
  return shape.data;
}

/** The only encoder: no caller can write a bare turn array or an older shape. */
export function encodeScript(script: Script): StoredScript {
  const shape = scriptSchema.safeParse(script);
  if (!shape.success) {
    throw new InvalidStoredScriptError(
      `script cannot be encoded: ${describeZodIssues(shape.error)}`,
    );
  }
  return decodeStoredScript({
    ...shape.data,
    version: SCRIPT_DOCUMENT_VERSION,
  });
}
