import type { ExecutionPrincipal } from '@keeco/agent-runtime';
import type { SessionModelRoute } from '@keeco/contracts';
import type {
  ModelSelectionInput,
  ModelSelectionResult,
  ModelSelectionService,
  StrategyPin
} from '@keeco/harness';

export interface ModelSelectionRequest {
  readonly principal: ExecutionPrincipal;
  readonly prompt: string;
  readonly sessionId?: string;
  readonly role: ModelSelectionInput['role'];
  readonly explicitKey?: string;
  /** Explicit generation controls must retain their protocol semantics across models. */
  readonly requireMatchingParameterProfile?: boolean;
  readonly idempotencyKey: string;
}
export type SessionModelSelection = ModelSelectionResult & {
  readonly modelRoute?: SessionModelRoute;
};

export interface SessionModelSelectionPort {
  select(
    request: ModelSelectionRequest,
    signal: AbortSignal
  ): Promise<SessionModelSelection | null>;
}

async function cancellable<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        signal.throwIfAborted();
        return read();
      }),
      new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })
    ]);
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
  }
}

/** The candidate source and decision store are host ports. This adapter owns no
 * credential, model registry or persistence. Admission reauthorizes the returned model. */
export function createSessionModelSelectionPort(options: {
  service: Pick<ModelSelectionService, 'select'>;
  candidates(
    request: ModelSelectionRequest,
    signal: AbortSignal
  ): Promise<Omit<ModelSelectionInput, 'role' | 'explicitKey'>>;
  /** Must atomically retain the first choice for this admission key, rejecting mismatched requests.
   * Replays must recheck current permission; retention is not a grant. */
  retain(
    request: ModelSelectionRequest,
    decide: () => Promise<ModelSelectionResult>,
    signal: AbortSignal
  ): Promise<ModelSelectionResult>;
  policy?: StrategyPin;
}): SessionModelSelectionPort {
  return {
    async select(request, signal) {
      signal.throwIfAborted();
      const stable = structuredClone(request);
      const input = await cancellable(signal, () => options.candidates(stable, signal));
      signal.throwIfAborted();
      const result = await cancellable(signal, () =>
        options.retain(
          stable,
          () =>
            options.service.select(
              {
                ...input,
                role: stable.role,
                ...(stable.explicitKey ? { explicitKey: stable.explicitKey } : {})
              },
              signal,
              options.policy
            ),
          signal
        )
      );
      signal.throwIfAborted();
      const candidate = input.candidates.find((c) => c.key === result.key);
      if (
        !candidate ||
        (stable.explicitKey && result.key !== stable.explicitKey) ||
        candidate.contextWindowTokens === null ||
        candidate.maxOutputTokens === null ||
        candidate.contextWindowTokens < input.inputTokens + input.outputTokens ||
        candidate.maxOutputTokens < input.outputTokens ||
        input.requiredCapabilities.some(
          (capability) => !candidate.capabilities.includes(capability)
        )
      )
        throw new Error('model_selection_retained_candidate_unavailable');
      return result;
    }
  };
}
