import type {
  ModelResponse,
  ModelClient,
  ModelGenerateRequest,
  ModelStreamDelta
} from '@keeco/agent-protocol';
import { providerError } from './errors.js';

/**
 * Compatibility entry point. Dispatch once: a timeout or interrupted response
 * does not prove that the supplier stopped or did not bill the request.
 * A new attempt requires an explicit caller action. Tool fragments remain
 * buffered until the provider confirms a complete, valid response, unless a
 * host consumer explicitly supports provisional tool argument previews.
 */
export async function generateWithEmptyCompletionRetry(
  generate: (request: ModelGenerateRequest) => Promise<ModelResponse>,
  request: ModelGenerateRequest,
  _wait?: (attempt: number, signal?: AbortSignal) => Promise<void>
): Promise<ModelResponse> {
  if (request.signal?.aborted)
    throw providerError('provider_cancelled', 0, 'model provider call cancelled');
  const toolDeltas: ModelStreamDelta[] = [];
  let previewed = false;
  const onDelta = request.onDelta
    ? (delta: ModelStreamDelta) => {
        if (delta.toolCall) {
          if (request.streamToolArguments) {
            previewed = true;
            request.onDelta!({ toolCall: delta.toolCall });
          } else toolDeltas.push({ toolCall: delta.toolCall });
        }
        if (delta.text || delta.reasoning) {
          previewed = true;
          request.onDelta!({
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
    if (previewed) request.onDelta?.({ reset: true });
    // Keep the original failure and any spent usage for reconciliation.
    throw error;
  }
}

export function withEmptyCompletionRetry(client: ModelClient): ModelClient {
  return {
    id: client.id,
    generate: (request) =>
      generateWithEmptyCompletionRetry((next) => client.generate(next), request)
  };
}
