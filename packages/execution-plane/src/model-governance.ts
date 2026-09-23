import { isEntityId, newEntityId } from '@keeco/ids';
import type { ModelClient, ModelGenerateRequest } from '@keeco/agent-runtime';
import {
  createDispatchModelClient,
  createMeteredModelClient,
  createTracedModelClient,
  type AuthorizedModelBinding,
  type ModelPrincipal,
  type TraceSink
} from '@keeco/model-gateway';
import type { QuotaGuard } from '@keeco/quota';
import type { UsageMeter } from '@keeco/usage';

/** Preserve historical metering keys on replay; new KeeCo request IDs are UUID v7. */
export function governedModelRequestId(request: ModelGenerateRequest): string {
  const attemptId = request.invocation?.attemptId;
  if (!attemptId) return newEntityId();
  return isEntityId(attemptId) ? attemptId : `attempt:${attemptId}`;
}

/** Shared API/worker execution policy: authorize, limit, meter and trace each call. */
export function createGovernedDispatchModelClient(
  options: Parameters<typeof createDispatchModelClient>[0] & {
    quotaGuard: QuotaGuard;
    usageMeter: UsageMeter | null;
    traceSink: TraceSink | null;
    onError?: (message: string) => void;
  }
): ModelClient {
  const { quotaGuard, usageMeter, traceSink } = options;
  return createDispatchModelClient({
    ...options,
    // Provider rpm quota (P09): consumed from the SAME single verified
    // resolution, before the upstream call; tpm needs post-call token
    // accounting — registered as a gap.
    onQuota: async (binding) => {
      // The migrated legacy catalog uses 0 for "no rpm limit"; keeco's
      // schema reserves null for that. Both mean "do not enforce" —
      // enforcing 0 would refuse every call.
      if (binding.provider.rpmLimit === null || binding.provider.rpmLimit < 1) return;
      await quotaGuard.enforceRequest({
        tenantId: binding.model.tenantId,
        subject: `provider:${binding.provider.id}:rpm`,
        limit: binding.provider.rpmLimit,
        windowMs: 60_000
      });
    },
    // Metering and request tracing (追踪板块) compose per generate():
    // one requestId shared by the usage ledger event and the trace row
    // so a billed call correlates with its trace; tracing stays
    // independent of metering so traces exist even when the usage
    // ledger is unavailable.
    ...(usageMeter || traceSink
      ? {
          wrap: (
            inner: ModelClient,
            binding: AuthorizedModelBinding,
            principal: ModelPrincipal,
            request: ModelGenerateRequest
          ) => {
            const requestId = governedModelRequestId(request);
            let client: ModelClient = inner;
            if (usageMeter) {
              client = createMeteredModelClient(client, usageMeter, {
                tenantId: principal.tenantId,
                // Metered as the run principal (the billable subject),
                // never as the worker.
                subjectUserId: principal.userId,
                requestId,
                modelCatalogId: binding.model.id,
                modelId: binding.model.modelId,
                routeId: binding.route.id,
                providerId: binding.provider.id,
                protocol: binding.route.protocol
              });
            }
            if (traceSink) {
              client = createTracedModelClient(
                client,
                {
                  tenantId: principal.tenantId,
                  userId: principal.userId,
                  requestId,
                  modelCatalogId: binding.model.id,
                  modelId: binding.model.modelId,
                  upstreamModel: binding.route.upstreamModelId,
                  providerId: binding.provider.id,
                  providerName: binding.provider.name,
                  protocol: binding.route.protocol
                },
                {
                  sink: traceSink,
                  onError: (message) => options.onError?.(message)
                }
              );
            }
            return client;
          }
        }
      : {})
  });
}
