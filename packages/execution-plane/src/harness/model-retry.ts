import type { ModelClient, ModelGenerateRequest, ModelResponse } from '@keeco/agent-protocol';
import type { SessionModelRetry } from '@keeco/contracts';
import { LlmError } from '@keeco/harness/runtime/models';
import {
  isProviderHttpError,
  isTransientProviderRefusal,
  transientRetryDelay
} from '@keeco/model-adapters';

const MAX_MODEL_RETRIES = 10;
const TRANSIENT_HTTP_STATUSES = new Set([408, 500, 502, 504]);

function modelRetryReason(
  error: Error & { code: unknown }
): SessionModelRetry['reason'] | undefined {
  const { code } = error;
  if (code === 'provider_rate_limited' && isTransientProviderRefusal(error)) return code;
  if (
    code === 'provider_quota_exceeded' ||
    code === 'monthly_quota_exceeded' ||
    code === 'connected_model_inference_budget_exhausted'
  ) {
    if ('usage' in error && error.usage !== undefined) return undefined;
    return 'provider_quota_exceeded';
  }
  if (code === 'quota_exceeded')
    return 'subject' in error &&
      typeof error.subject === 'string' &&
      /:(?:spend|cost)$/.test(error.subject)
      ? 'provider_quota_exceeded'
      : 'provider_rate_limited';
  // A connected peer's terminal error confirms the inference failed.
  if (!isProviderHttpError(error))
    return code === 'provider_service_unavailable' || code === 'connected_model_unavailable'
      ? code
      : undefined;
  if (
    code === 'provider_timeout' ||
    code === 'provider_unreachable' ||
    code === 'provider_stream_interrupted'
  )
    return code;
  if (
    code !== 'provider_http_error' ||
    error.usage !== undefined ||
    (!isTransientProviderRefusal(error) && !TRANSIENT_HTTP_STATUSES.has(error.status))
  )
    return undefined;
  if (error.status === 429) return 'provider_rate_limited';
  if (error.status === 408) return 'provider_timeout';
  return 'provider_service_unavailable';
}

/** Each retry re-enters the governed client, including its live authority and metering checks. */
export async function dispatchWithModelRetry(
  client: ModelClient,
  request: ModelGenerateRequest,
  publishRetry: (status: SessionModelRetry | null) => void
): Promise<ModelResponse> {
  let retryVisible = false;
  for (let retry = 0; ; retry++) {
    let active = true;
    let streamed = false;
    let declaredTool = false;
    request.signal?.throwIfAborted();
    try {
      return await client.generate({
        ...request,
        ...(retry > 0 ? { recoveryAttempt: (request.recoveryAttempt ?? 0) + retry } : {}),
        onDelta: (delta) => {
          if (!active || request.signal?.aborted) return;
          streamed = !delta.reset;
          if (
            retryVisible &&
            !delta.reset &&
            (delta.text ||
              delta.reasoning ||
              delta.reasoningSummary ||
              delta.toolCall ||
              delta.toolCallComplete)
          ) {
            retryVisible = false;
            publishRetry(null);
          }
          declaredTool ||= !!delta.toolCallComplete;
          request.onDelta?.(delta);
        }
      });
    } catch (error) {
      active = false;
      // A declared tool may already have been admitted by the stream consumer.
      // Only the uncommitted assistant tail can be replaced inside this call.
      if (
        request.signal?.aborted ||
        declaredTool ||
        !(error instanceof Error) ||
        !('code' in error)
      )
        throw error;
      const reason = modelRetryReason(error);
      if (!reason) throw error;
      if (retry === MAX_MODEL_RETRIES) {
        const provider = isProviderHttpError(error) ? error : undefined;
        throw new LlmError(provider?.message ?? reason, reason, {
          cause: error,
          ...(provider && provider.status >= 100 ? { status: provider.status } : {}),
          retryCount: retry
        });
      }
      if (streamed) request.onDelta?.({ reset: true });
      retryVisible = true;
      publishRetry({ attempt: retry + 1, maxRetries: MAX_MODEL_RETRIES, reason });
      await transientRetryDelay(retry, request.signal);
    } finally {
      active = false;
    }
  }
}
