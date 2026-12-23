import type { ModelRoleName, ModelRouteKind } from './model-routes.config';

export interface ModelCandidate {
  role: ModelRoleName;
  kind: ModelRouteKind;
  providerId: string;
  modelId: string;
  apiKeyEnv?: string;
  model: unknown;
  vision: boolean;
}

export interface ModelRouteFailure {
  candidate: ModelCandidate;
  error: unknown;
}

export class ModelRoutesExhaustedError extends Error {
  readonly failures: readonly ModelRouteFailure[];

  constructor(failures: readonly ModelRouteFailure[]) {
    const summary = failures
      .map(({ candidate, error }) => {
        const detail = error instanceof Error ? error.message : String(error);
        return `${candidate.providerId}/${candidate.modelId}${candidate.apiKeyEnv ? `[${candidate.apiKeyEnv}]` : ''}: ${detail}`;
      })
      .join('; ');
    super(
      failures.length === 0
        ? 'No usable model routes are configured'
        : `All model routes failed: ${summary}`,
    );
    this.name = 'ModelRoutesExhaustedError';
    this.failures = failures;
  }
}

/**
 * Try every candidate in order. Provider errors move to the next candidate;
 * callers can mark an error terminal (for example an invalid structured answer)
 * to stop the chain and leave it to the existing repair loop.
 */
export async function runModelFallback<T>(
  candidates: readonly ModelCandidate[],
  attempt: (candidate: ModelCandidate) => Promise<T>,
  isTerminal: (error: unknown) => boolean = () => false,
): Promise<T> {
  if (candidates.length === 0) throw new ModelRoutesExhaustedError([]);
  const failures: ModelRouteFailure[] = [];
  for (const candidate of candidates) {
    try {
      return await attempt(candidate);
    } catch (error) {
      if (isTerminal(error)) throw error;
      failures.push({ candidate, error });
    }
  }
  throw new ModelRoutesExhaustedError(failures);
}
