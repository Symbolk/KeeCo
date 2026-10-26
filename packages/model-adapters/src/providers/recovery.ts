import type { ModelResponse } from '@keeco/agent-protocol';
import type { ModelClient, ModelGenerateRequest, ModelStreamDelta } from '@keeco/agent-protocol';
import { isProviderHttpError, providerError, type ProviderHttpError } from './errors.js';
import type { ProviderUsage } from './types.js';

function recoverable(error: ProviderHttpError): boolean {
  switch (error.code) {
    case 'provider_empty_completion':
    case 'provider_stream_interrupted':
    case 'provider_truncated':
    case 'provider_timeout':
    case 'provider_unreachable':
      return true;
    case 'provider_http_error':
      return error.status === 408 || error.status === 429 || error.status >= 500;
    default:
      return false;
  }
}

function addUsage(left?: ProviderUsage, right?: ProviderUsage): ProviderUsage | undefined {
  if (!left) return right;
  if (!right) return left;
  return {
    promptTokens: left.promptTokens + right.promptTokens,
    completionTokens: left.completionTokens + right.completionTokens,
    totalTokens: left.totalTokens + right.totalTokens,
    ...(left.cacheReadTokens !== undefined && right.cacheReadTokens !== undefined
      ? { cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens }
      : {}),
    ...(left.cacheWriteTokens !== undefined || right.cacheWriteTokens !== undefined
      ? { cacheWriteTokens: (left.cacheWriteTokens ?? 0) + (right.cacheWriteTokens ?? 0) }
      : {})
  };
}

/**
 * Abortable backoff sleep over the platform timer global — the same contract
 * `node:timers/promises setTimeout(ms, undefined, { signal })` had (reject on
 * abort), without the Node builtin: the mobile trusted bundle installs a real
 * native-backed `setTimeout` before any adapter runs.
 */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('The operation was aborted'));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(new Error('The operation was aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

async function waitBeforeRetry(attempt: number, signal?: AbortSignal): Promise<void> {
  // Backoff controls request frequency, never input/output length or retry count.
  await delay(Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5)), signal);
}

/**
 * Retry provider failures inside one durable dispatch. Every attempt sends the
 * original transcript/instructions/tools unchanged. No continuation prompts,
 * shortening. Three attempts bound transient outages and accumulated cost. Cancellation stops both
 * generation and backoff; permanent configuration/auth/refusal failures surface.
 * Incomplete tool fragments never execute. Text previews are reset on failure;
 * only the successful generation becomes the answer, with all usage accounted.
 */
export async function generateWithEmptyCompletionRetry(
  generate: (request: ModelGenerateRequest) => Promise<ModelResponse>,
  request: ModelGenerateRequest,
  wait: (attempt: number, signal?: AbortSignal) => Promise<void> = waitBeforeRetry
): Promise<ModelResponse> {
  let carriedUsage: ProviderUsage | undefined;
  for (let attempt = 0; ; attempt += 1) {
    if (request.signal?.aborted)
      throw providerError('provider_cancelled', 0, 'model provider call cancelled', carriedUsage);
    const toolDeltas: ModelStreamDelta[] = [];
    let previewed = false;
    const onDelta = request.onDelta
      ? (delta: ModelStreamDelta) => {
          if (delta.toolCall) toolDeltas.push({ toolCall: delta.toolCall });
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
      const response = await generate({
        ...request,
        ...(attempt > 0 ? { recoveryAttempt: attempt } : {}),
        ...(onDelta ? { onDelta } : {})
      });
      for (const delta of toolDeltas) request.onDelta?.(delta);
      if (!carriedUsage) return response;
      return { ...response, usage: addUsage(carriedUsage, response.usage)! };
    } catch (error) {
      if (!isProviderHttpError(error)) throw error;
      const usage = addUsage(carriedUsage, error.usage);
      if (!recoverable(error) || request.signal?.aborted || attempt >= 2)
        throw providerError(error.code, error.status, error.message, usage);
      carriedUsage = usage;
      if (previewed) request.onDelta?.({ reset: true });
      try {
        await wait(attempt, request.signal);
      } catch (waitError) {
        if (!request.signal?.aborted) throw waitError;
        throw providerError('provider_cancelled', 0, 'model provider call cancelled', carriedUsage);
      }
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
