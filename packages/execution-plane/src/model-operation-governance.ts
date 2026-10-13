import { newEntityId } from '@keeco/ids';
import {
  createNativeModelCall,
  type GatewayTraceRecord,
  type TraceSink
} from '@keeco/model-gateway';
import type { QuotaGuard } from '@keeco/quota';
import type { UsageMeter } from '@keeco/usage';
import { createSpendCappedRecorder, enforceSpendGate, enforceTpmGate } from './model-governance.js';
import {
  reserveProviderBudget,
  boundNativeProviderRequest,
  scheduleProviderCall
} from './provider-budget.js';

/** Media and embedding operations share the language gateway's authorization and accounting. */
export function createGovernedNativeModelCall(
  options: Parameters<typeof createNativeModelCall>[0] & {
    quotaGuard: QuotaGuard;
    usageMeter: UsageMeter | null;
    traceSink: TraceSink | null;
    onError?: (message: string) => void;
  }
): ReturnType<typeof createNativeModelCall> {
  return createNativeModelCall({
    ...options,
    onStart: async (binding, principal, request) => {
      const bounds = boundNativeProviderRequest(binding, request);
      if (binding.provider.rpmLimit !== null && binding.provider.rpmLimit >= 1)
        await options.quotaGuard.enforceRequest({
          tenantId: binding.model.tenantId,
          subject: `provider:${binding.provider.id}:rpm`,
          limit: binding.provider.rpmLimit,
          windowMs: 60_000
        });
      await enforceTpmGate(options.quotaGuard, binding, options.onError);
      await enforceSpendGate(options.quotaGuard, binding, options.onError);
      const requestId = newEntityId();
      const startedAt = new Date();
      const base: GatewayTraceRecord = {
        requestId,
        traceId: requestId,
        tenantId: principal.tenantId,
        userId: principal.userId,
        status: 'started',
        stage: 'provider',
        statusCode: 0,
        errorReason: null,
        errorMessage: null,
        modelCatalogId: binding.model.id,
        providerId: binding.provider.id,
        platformModel: binding.model.modelId,
        upstreamModel: binding.route.upstreamModelId,
        providerName: binding.provider.name,
        protocol: binding.route.protocol,
        streaming:
          request.operation === 'stream' ||
          (!(request.body instanceof FormData) && request.body['stream'] === true),
        callerType: 'gateway',
        agentId: null,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        latencyMs: 0,
        firstChunkLatencyMs: 0,
        requestSummary: {
          protocol: binding.route.protocol,
          operation: request.operation ?? 'inference',
          encoding: request.body instanceof FormData ? 'multipart' : 'json'
        },
        responseSummary: {},
        stageEvents: [],
        spans: [],
        startedAt,
        completedAt: null
      };
      const trace = async (record: GatewayTraceRecord) => {
        try {
          await options.traceSink?.write(record);
        } catch {
          options.onError?.('native model trace write failed');
        }
      };
      await trace(base);
      let releaseSlot: (() => Promise<void>) | undefined;
      let settlement: Awaited<ReturnType<typeof reserveProviderBudget>> | undefined;
      return {
        beforeDispatch: async () => {
          releaseSlot ??= await scheduleProviderCall(
            options.quotaGuard,
            binding,
            principal.userId,
            request.signal,
            requestId
          );
          if (request.operation !== 'count_tokens') {
            settlement ??= await reserveProviderBudget(
              options.quotaGuard,
              binding,
              undefined,
              bounds,
              requestId
            );
          }
          if (
            !options.usageMeter ||
            request.operation === 'count_tokens' ||
            binding.provider.ownerUserId != null
          )
            return;
          // Multipart/media estimates require their own unit pricing. Do not
          // silently treat media bytes as language tokens.
          await options.usageMeter.reserve({
            tenantId: binding.model.tenantId,
            subjectUserId: binding.resourcePrincipal?.userId ?? principal.userId,
            requestId,
            modelCatalogId: binding.model.id,
            pricing: binding.model.pricing
              ? { ...binding.model.pricing, providerKey: binding.provider.providerKey }
              : null,
            estimatedTokens:
              request.body instanceof FormData ||
              ![
                'openai.chat',
                'openai.responses',
                'anthropic.messages',
                'gemini.generate_content',
                'ark.chat',
                'openai.embeddings'
              ].includes(request.protocol)
                ? null
                : Math.max(
                    1,
                    Math.ceil(Buffer.byteLength(JSON.stringify(request.body), 'utf8') / 4)
                  )
          });
        },
        settle: async (receipt) => {
          if (receipt.dispatched === false || !receipt.errorCode) await releaseSlot?.();
          await settlement?.(
            receipt.dispatched === false
              ? { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
              : (receipt.usage ?? null)
          ).catch((error) =>
            options.onError?.(`Provider budget settlement unconfirmed: ${String(error)}`)
          );
          const usage = receipt.usage ?? { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
          const errorCode = receipt.errorCode ?? (receipt.usage ? null : 'usage_unavailable');
          if (options.usageMeter && request.operation !== 'count_tokens') {
            try {
              await createSpendCappedRecorder(
                options.usageMeter,
                options.quotaGuard,
                binding,
                options.onError
              ).record({
                id: newEntityId(),
                tenantId: binding.model.tenantId,
                subjectUserId: binding.resourcePrincipal?.userId ?? principal.userId,
                requestId,
                modelCatalogId: binding.model.id,
                modelId: binding.model.modelId,
                routeId: binding.route.id,
                providerId: binding.provider.id,
                protocol: binding.route.protocol,
                status: receipt.status,
                errorCode:
                  receipt.dispatched === false
                    ? 'admission_refused'
                    : receipt.usage
                      ? errorCode
                      : 'usage_unavailable',
                usage
              });
            } catch {
              options.onError?.('native model usage write failed');
            }
          }
          if (
            request.operation !== 'count_tokens' &&
            receipt.usage &&
            binding.provider.tpmLimit &&
            usage.totalTokens > 0
          ) {
            try {
              await options.quotaGuard.checkRequest({
                tenantId: binding.model.tenantId,
                subject: `provider:${binding.provider.id}:tpm`,
                limit: binding.provider.tpmLimit,
                windowMs: 60_000,
                amount: usage.totalTokens
              });
            } catch {
              options.onError?.('native model token accounting failed');
            }
          }
          await trace({
            ...base,
            ...usage,
            status: receipt.status,
            statusCode: receipt.statusCode,
            errorReason: errorCode,
            completedAt: new Date(),
            latencyMs: Date.now() - startedAt.getTime(),
            responseSummary: {
              usageReported: Boolean(receipt.usage),
              receivedBytes: receipt.receivedBytes
            }
          });
        }
      };
    }
  });
}
