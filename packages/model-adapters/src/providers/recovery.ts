import type {
  ModelResponse,
  ModelClient,
  ModelGenerateRequest,
  ModelStreamDelta
} from '@keeco/agent-protocol';
import { providerError, isProviderHttpError } from './errors.js';

/**
 * Compatibility entry point. By default dispatch once: a timeout or interrupted response
 * does not prove that the supplier stopped or did not bill the request.
 * A new attempt requires an explicit caller action. Tool fragments remain
 * buffered until the provider confirms a complete, valid response, unless a
 * host consumer explicitly supports provisional tool argument previews.
 */
export async function generateWithEmptyCompletionRetry(
  generate: (request: ModelGenerateRequest) => Promise<ModelResponse>,
  request: ModelGenerateRequest,
  wait?: (attempt: number, signal?: AbortSignal) => Promise<void>,
  policy?: { transientHttpRetries: 0 | 1 | 2 }
): Promise<ModelResponse> {
  if (request.signal?.aborted)
    throw providerError('provider_cancelled', 0, 'model provider call cancelled');
  for (let attempt = 0; ; attempt++) {
    const toolDeltas: ModelStreamDelta[] = [];
    let previewed = false;
    let declared = false;
    const onDelta = request.onDelta
      ? (delta: ModelStreamDelta) => {
          if (delta.toolCall) {
            // Declaration consumers also need earlier, still-open tool items
            // to preserve ordering across mutating or interactive barriers.
            if (request.streamToolArguments || request.streamToolDeclarations) {
              previewed = true;
              request.onDelta!({ toolCall: delta.toolCall });
            } else toolDeltas.push({ toolCall: delta.toolCall });
          }
          if (
            delta.toolCallComplete &&
            request.streamToolDeclarations &&
            !request.signal?.aborted
          ) {
            declared = true;
            request.onDelta!({ toolCallComplete: delta.toolCallComplete });
          }
          if (delta.text || delta.reasoning || delta.reasoningSummary) {
            previewed = true;
            request.onDelta!({
              ...(delta.reasoningSummary ? { reasoningSummary: delta.reasoningSummary } : {}),
              ...(delta.text ? { text: delta.text } : {}),
              ...(delta.reasoning ? { reasoning: delta.reasoning } : {})
            });
          }
        }
      : undefined;
    try {
      const response = await generate({ ...request, ...(onDelta ? { onDelta } : {}) });
      for (const delta of toolDeltas) request.onDelta?.(delta);
      return response;
    } catch (error) {
      // A consumer may already be reading against this attempt. A replacement
      // generation cannot reuse that declaration or reset its identity.
      if (declared) throw error;
      if (previewed) request.onDelta?.({ reset: true });
      // Only a definite HTTP refusal without reported inference usage may be
      // retried by an explicitly configured host. Timeouts, partial streams,
      // truncated tools, and unknown outcomes require caller recovery instead.
      if (
        !previewed &&
        !toolDeltas.length &&
        attempt < (policy?.transientHttpRetries ?? 0) &&
        isProviderHttpError(error) &&
        error.code === 'provider_http_error' &&
        [429, 502, 503, 504].includes(error.status) &&
        !error.usage &&
        !request.signal?.aborted
      ) {
        if (wait) await wait(attempt + 1, request.signal);
        else
          await new Promise<void>((resolve, reject) => {
            const abort = () => {
              clearTimeout(timer);
              reject(request.signal?.reason);
            };
            const timer = setTimeout(
              () => {
                request.signal?.removeEventListener('abort', abort);
                resolve();
              },
              500 * 2 ** attempt
            );
            request.signal?.addEventListener('abort', abort, { once: true });
            if (request.signal?.aborted) abort();
          });
        request.signal?.throwIfAborted();
        continue;
      }
      // Keep the original failure and any spent usage for reconciliation.
      throw error;
    }
  }
}

export function withEmptyCompletionRetry(client: ModelClient): ModelClient {
  return {
    id: client.id,
    generate: (request) =>
      generateWithEmptyCompletionRetry((next) => client.generate(next), request)
  };
}
