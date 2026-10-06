import type { ModelResponse } from '../../domain/driver.js';
import type { ModelClient, ModelGenerateRequest, ModelStreamDelta } from '../model.js';
import { isProviderHttpError, providerError, type ProviderErrorCode } from './errors.js';
import type { ProviderUsage } from './types.js';

/**
 * Completions that ended with nothing to act on: the model only reasoned, or
 * the stream closed before its terminal marker. Asking again is the only
 * useful response, and it is safe while nothing visible has been produced.
 */
const RECOVERABLE: ReadonlySet<ProviderErrorCode> = new Set([
  'provider_empty_completion',
  'provider_stream_interrupted'
]);

export const EMPTY_COMPLETION_RETRIES = 2;

const ATTEMPT_SEPARATOR = '\n\n';

function addUsage(left?: ProviderUsage, right?: ProviderUsage): ProviderUsage | undefined {
  if (!left) return right;
  if (!right) return left;
  return {
    promptTokens: left.promptTokens + right.promptTokens,
    completionTokens: left.completionTokens + right.completionTokens,
    totalTokens: left.totalTokens + right.totalTokens
  };
}

/**
 * Re-asks the same request when a completion comes back empty, inside ONE
 * logical model call: durable dispatch keys calls by request content, so a
 * retry above this layer would replay the recorded failure instead.
 *
 * A retry is refused once any answer text or tool-call delta has streamed —
 * the consumer already showed it. Streamed reasoning is different: it stays,
 * and the final response's reasoning starts with everything that streamed,
 * so live previews and the committed message agree. Usage of abandoned
 * attempts is added to the result, because those tokens were spent.
 */
export async function generateWithEmptyCompletionRetry(
  generate: (request: ModelGenerateRequest) => Promise<ModelResponse>,
  request: ModelGenerateRequest,
  retries = EMPTY_COMPLETION_RETRIES
): Promise<ModelResponse> {
  let carriedReasoning = '';
  let carriedUsage: ProviderUsage | undefined;
  for (let attempt = 0; ; attempt += 1) {
    let answered = false;
    let reasoning = '';
    const forward = request.onDelta;
    const onDelta = forward
      ? (delta: ModelStreamDelta) => {
          if (delta.text || delta.toolCall) answered = true;
          if (delta.reasoning) reasoning += delta.reasoning;
          forward(delta);
        }
      : undefined;
    try {
      const response = await generate(onDelta ? { ...request, onDelta } : request);
      if (!carriedReasoning && !carriedUsage) return response;
      const usage = addUsage(carriedUsage, response.usage);
      const joinedReasoning = carriedReasoning + (response.reasoning ?? '');
      return {
        ...response,
        ...(joinedReasoning ? { reasoning: joinedReasoning } : {}),
        ...(usage ? { usage } : {})
      };
    } catch (error) {
      if (
        !isProviderHttpError(error) ||
        !RECOVERABLE.has(error.code) ||
        answered ||
        attempt >= retries ||
        request.signal?.aborted
      ) {
        if (isProviderHttpError(error) && carriedUsage)
          throw providerError(
            error.code,
            error.status,
            error.message,
            addUsage(carriedUsage, error.usage)
          );
        throw error;
      }
      carriedUsage = addUsage(carriedUsage, error.usage);
      if (reasoning) {
        carriedReasoning += reasoning + ATTEMPT_SEPARATOR;
        forward?.({ reasoning: ATTEMPT_SEPARATOR });
      }
    }
  }
}

export function withEmptyCompletionRetry(
  client: ModelClient,
  retries = EMPTY_COMPLETION_RETRIES
): ModelClient {
  return {
    id: client.id,
    generate: (request) =>
      generateWithEmptyCompletionRetry((next) => client.generate(next), request, retries)
  };
}
