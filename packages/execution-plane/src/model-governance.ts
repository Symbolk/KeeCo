import {
  currentModelInvocationOrigin,
  withModelInvocationOrigin,
  type InvocationContext
} from '@keeco/agent-runtime';
import {
  GoalModelBudgetError,
  withGoalModelBudget,
  type GoalModelBudgetResolver
} from './goal-model-budget.js';
import { newEntityId } from '@keeco/ids';
import { validateModelDispatch } from '@keeco/agent-protocol';
import {
  isProviderHttpError,
  type ModelClient,
  type ModelGenerateRequest
} from '@keeco/agent-runtime';
import {
  createDispatchModelClient,
  createAdHocModelCall,
  createMeteredModelClient,
  createTracedModelClient,
  type AuthorizedNativeBinding,
  type ModelPrincipal,
  type TraceSink
} from '@keeco/model-gateway';
import { QuotaExceededError, type QuotaGuard } from '@keeco/quota';
import {
  computeCostMicros,
  resolvePricingAt,
  type UsageMeter,
  type UsageRecorder
} from '@keeco/usage';
import { reserveProviderBudget, providerBudgetRequest } from './provider-budget.js';

/** The durable attempt key cannot change until historical usage rows are remapped. */
export function governedModelRequestId(request: ModelGenerateRequest): string {
  const attemptId = request.invocation?.attemptId;
  if (!attemptId) return request.auditRequestId ?? newEntityId();
  const recovery = request.recoveryAttempt;
  return Number.isSafeInteger(recovery) && Number(recovery) > 0
    ? `attempt:${attemptId}:recovery:${recovery}`
    : `attempt:${attemptId}`;
}

const TPM_WINDOW_MS = 60_000;

function withMonthlyAdmission(
  inner: ModelClient,
  meter: UsageMeter | null,
  binding: AuthorizedNativeBinding,
  principal: ModelPrincipal,
  requestId: string
): ModelClient {
  if (!meter || binding.provider.ownerUserId != null) return inner;
  return {
    id: `monthly:${inner.id}`,
    async generate(request) {
      let reserved = false;
      const original = request.beforeDispatch;
      return inner.generate({
        ...request,
        beforeDispatch: async (current, signal) => {
          const baseline = { ...current };
          if (original) baseline.beforeDispatch = original;
          else delete baseline.beforeDispatch;
          await validateModelDispatch(baseline, signal);
          signal?.throwIfAborted();
          if (reserved) return;
          await meter.reserve({
            tenantId: binding.model.tenantId,
            subjectUserId: binding.resourcePrincipal?.userId ?? principal.userId,
            requestId,
            modelCatalogId: binding.model.id,
            pricing: binding.model.pricing
              ? { ...binding.model.pricing, providerKey: binding.provider.providerKey }
              : null,
            estimatedTokens: Math.max(
              1,
              Math.ceil(
                Buffer.byteLength(
                  JSON.stringify({
                    transcript: current.transcript,
                    tools: current.tools,
                    instructions: current.instructions
                  }),
                  'utf8'
                ) / 4
              )
            )
          });
          reserved = true;
        }
      });
    }
  };
}
const tpmSubject = (providerId: string): string => `provider:${providerId}:tpm`;
/** Mirrors the rpm rule: null or < 1 means "do not enforce". */
const tpmLimitOf = (binding: AuthorizedNativeBinding): number | null => {
  const limit = binding.provider.tpmLimit;
  return limit !== null && limit >= 1 ? limit : null;
};

/**
 * Provider tpm pre-call gate (P12/B04): refuse BEFORE the provider call when
 * the tenant's provider token window is already over — a read-only peek, so
 * the gate never fabricates a consumed unit. When the backend cannot report
 * status the gate is skipped with a diagnosis (fail-visible, never silently
 * treated as admitted).
 */
export async function enforceTpmGate(
  quotaGuard: QuotaGuard,
  binding: AuthorizedNativeBinding,
  onError?: (message: string) => void
): Promise<void> {
  const limit = tpmLimitOf(binding);
  if (limit === null) return;
  const peek = await quotaGuard.peekRequest({
    tenantId: binding.model.tenantId,
    subject: tpmSubject(binding.provider.id),
    limit,
    windowMs: TPM_WINDOW_MS
  });
  if (peek === null) {
    onError?.(
      `provider tpm pre-check unavailable for ${binding.provider.id}; the quota backend does not expose window status`
    );
    return;
  }
  if (!peek.allowed)
    throw new QuotaExceededError(tpmSubject(binding.provider.id), peek.retryAfterMs);
}

const SPEND_WINDOW_MS = 86_400_000;
const spendSubject = (providerId: string): string => `provider:${providerId}:spend`;
/** Same rule as rpm/tpm: null or < 1 means "do not enforce". */
const spendLimitOf = (binding: AuthorizedNativeBinding): number | null => {
  const limit = binding.provider.spendLimitMicros;
  return limit !== null && limit !== undefined && limit >= 1 ? limit : null;
};

/**
 * Provider spend pre-call gate (P12/B04): the same read-only peek shape as
 * the tpm gate, over the tenant's provider spend window (micro-units, daily
 * sliding window). Already over the cap → refuse before the provider call; a
 * statusless backend → diagnosed skip, never a silent admission.
 */
export async function enforceSpendGate(
  quotaGuard: QuotaGuard,
  binding: AuthorizedNativeBinding,
  onError?: (message: string) => void
): Promise<void> {
  const limit = spendLimitOf(binding);
  if (limit === null) return;
  const peek = await quotaGuard.peekRequest({
    tenantId: binding.model.tenantId,
    subject: spendSubject(binding.provider.id),
    limit,
    windowMs: SPEND_WINDOW_MS
  });
  if (peek === null) {
    onError?.(
      `provider spend pre-check unavailable for ${binding.provider.id}; the quota backend does not expose window status`
    );
    return;
  }
  if (!peek.allowed)
    throw new QuotaExceededError(spendSubject(binding.provider.id), peek.retryAfterMs);
}

/**
 * Provider spend post-call accounting (P12/B04): charge the call's METERED
 * cost (never a client claim) into the tenant's provider spend window, but
 * ONLY on a 'recorded' ledger outcome — a replayed requestId settles as
 * 'duplicate' and never re-charges the cap, so spend enforcement obeys the
 * same receipt idempotency as billing (V47). No pricing on record → null
 * cost → nothing to charge; an over-limit outcome refuses the NEXT call and
 * never falsifies the settled one. A cap-less provider gets the shared meter
 * back unwrapped.
 */
export function createSpendCappedRecorder(
  meter: UsageMeter,
  quotaGuard: QuotaGuard,
  binding: AuthorizedNativeBinding,
  onError?: (message: string) => void
): UsageRecorder {
  const limit = spendLimitOf(binding);
  const recorder: UsageRecorder =
    binding.provider.ownerUserId != null
      ? { record: (input) => meter.recordUnbilled(input) }
      : meter;
  if (limit === null) return recorder;
  const charge = async (costMicros: number | null): Promise<void> => {
    if (costMicros === null || !Number.isSafeInteger(costMicros) || costMicros < 1) return;
    try {
      const decision = await quotaGuard.checkRequest({
        tenantId: binding.model.tenantId,
        subject: spendSubject(binding.provider.id),
        limit,
        windowMs: SPEND_WINDOW_MS,
        amount: costMicros
      });
      if (!decision.allowed)
        onError?.(
          `provider ${binding.provider.id} daily spend window is over (resets in ${decision.retryAfterMs}ms); the completed call stays billed, the next call is refused`
        );
    } catch (error) {
      onError?.(
        `provider ${binding.provider.id} spend accounting write failed (${String(error)}); cost not charged to the cap`
      );
    }
  };
  return {
    record: async (input) => {
      const settled = await recorder.record(input);
      // Only a fresh receipt charges the window — a duplicate is the same
      // bill already counted.
      if (settled.outcome === 'recorded') {
        const providerCost =
          binding.provider.ownerUserId != null
            ? computeCostMicros(resolvePricingAt(binding.model.pricing, new Date()), input.usage)
                ?.micros
            : undefined;
        await charge(
          providerCost !== undefined && providerCost <= BigInt(Number.MAX_SAFE_INTEGER)
            ? Number(providerCost)
            : settled.costMicros
        );
      }
      return settled;
    }
  };
}

/**
 * Provider tpm post-call accounting (P12/B04): charge the call's real token
 * total into the tenant's provider window in one atomic weighted consume.
 * The settled result is ALWAYS propagated unchanged — the provider effect
 * already happened, so an over-limit outcome refuses the NEXT call, never
 * fabricates a failure for this one (receipt truth, V47). A cancelled or
 * failed call keeps the tokens it already burned, exactly like metering.
 */
export function createTpmAccountingClient(
  inner: ModelClient,
  quotaGuard: QuotaGuard,
  binding: AuthorizedNativeBinding,
  onError?: (message: string) => void,
  requestId?: string
): ModelClient {
  const limit = tpmLimitOf(binding);
  const account = async (tokens: number | undefined): Promise<void> => {
    if (limit === null) return;
    if (!Number.isSafeInteger(tokens) || tokens === undefined || tokens < 1) return;
    try {
      const decision = await quotaGuard.checkRequest({
        tenantId: binding.model.tenantId,
        subject: tpmSubject(binding.provider.id),
        limit,
        windowMs: TPM_WINDOW_MS,
        amount: tokens
      });
      if (!decision.allowed)
        onError?.(
          `provider ${binding.provider.id} tpm window is over (resets in ${decision.retryAfterMs}ms); the completed call is recorded, the next call is refused`
        );
    } catch (error) {
      onError?.(`provider tpm accounting write failed (${String(error)}); tokens not recorded`);
    }
  };
  return {
    id: `tpm:${inner.id}`,
    async generate(request: ModelGenerateRequest) {
      const settlements: Awaited<ReturnType<typeof reserveProviderBudget>>[] = [];
      const original = request.beforeInferenceDispatch;
      const guarded = {
        ...providerBudgetRequest(binding, request),
        beforeInferenceDispatch: async (current: ModelGenerateRequest, signal?: AbortSignal) => {
          if (original) await original(current, signal);
          signal?.throwIfAborted();
          // Each HTTP recovery attempt may incur cost. Never reuse a prior
          // attempt's reservation merely because generate() has not returned.
          settlements.push(
            await reserveProviderBudget(
              quotaGuard,
              binding,
              current,
              undefined,
              requestId ?? governedModelRequestId(request)
            )
          );
        }
      };
      const settle = async (
        usage: Parameters<Awaited<ReturnType<typeof reserveProviderBudget>>>[0]
      ) => {
        await Promise.all(
          settlements.map((finish, i) => finish(i === settlements.length - 1 ? usage : null))
        );
      };
      try {
        const response = await inner.generate(guarded);
        await settle(response.usage ?? null).catch((reason) =>
          onError?.(`Provider budget settlement unconfirmed: ${String(reason)}`)
        );
        await account(response.usage?.totalTokens);
        return response;
      } catch (error) {
        await settle(isProviderHttpError(error) ? (error.usage ?? null) : null).catch((reason) =>
          onError?.(`Provider budget settlement unconfirmed: ${String(reason)}`)
        );
        await account(isProviderHttpError(error) ? error.usage?.totalTokens : undefined);
        throw error;
      }
    }
  };
}

/** Shared API/worker execution policy: authorize, limit, meter and trace each call. */
export function createGovernedDispatchModelClient(
  options: Parameters<typeof createDispatchModelClient>[0] & {
    goalBudget?: GoalModelBudgetResolver;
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
    // resolution, before the upstream call. Provider tpm (P12/B04): the
    // pre-call gate peeks the token window; post-call accounting charges the
    // real token total (see createTpmAccountingClient).
    onQuota: async (binding) => {
      // The migrated legacy catalog uses 0 for "no rpm limit"; keeco's
      // schema reserves null for that. Both mean "do not enforce" —
      // enforcing 0 would refuse every call.
      if (binding.provider.rpmLimit !== null && binding.provider.rpmLimit >= 1)
        await quotaGuard.enforceRequest({
          tenantId: binding.model.tenantId,
          subject: `provider:${binding.provider.id}:rpm`,
          limit: binding.provider.rpmLimit,
          windowMs: 60_000
        });
      await enforceTpmGate(quotaGuard, binding, options.onError);
      // P12/B04: the same pre-call refusal shape over the provider's daily
      // spend window (micro-units of the pricing currency).
      await enforceSpendGate(quotaGuard, binding, options.onError);
    },
    // Metering and request tracing (追踪板块) compose per generate():
    // one requestId shared by the usage ledger event and the trace row
    // so a billed call correlates with its trace; tracing stays
    // independent of metering so traces exist even when the usage
    // ledger is unavailable. The wrap is ALWAYS present: provider tpm
    // post-call accounting (P12/B04) rides it even without meter/trace.
    wrap: (
      inner: ModelClient,
      binding: AuthorizedNativeBinding,
      principal: ModelPrincipal,
      request: ModelGenerateRequest
    ) => {
      const requestId = governedModelRequestId(request);
      let client: ModelClient = withMonthlyAdmission(
        options.wrap ? options.wrap(inner, binding, principal, request) : inner,
        usageMeter,
        binding,
        principal,
        requestId
      );
      if (usageMeter) {
        client = createMeteredModelClient(
          client,
          // P12/B04: spend charges ride the meter receipt — only a
          // 'recorded' outcome charges the cap (receipt idempotency).
          createSpendCappedRecorder(usageMeter, quotaGuard, binding, options.onError),
          {
            tenantId: binding.model.tenantId,
            // Resource usage is charged to its authorized member. Conversation
            // traces below stay with the caller; membership does not transfer them.
            subjectUserId: binding.resourcePrincipal?.userId ?? principal.userId,
            requestId,
            modelCatalogId: binding.model.id,
            modelId: binding.model.modelId,
            routeId: binding.route.id,
            providerId: binding.provider.id,
            protocol: binding.route.protocol
          }
        );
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
      // Outermost: tpm accounting sees the settled response (or the
      // burned usage on a provider error) after meter/trace.
      if (options.goalBudget) {
        const reservations = quotaGuard.reservations;
        if (!reservations) throw new Error('goal_budget_reservation_unavailable');
        client = withGoalModelBudget(client, binding, {
          resolve: options.goalBudget,
          reservations
        });
      }
      return createTpmAccountingClient(client, quotaGuard, binding, options.onError, requestId);
    }
  });
}

export type GovernedAdHocModelCall = (
  input: Parameters<ReturnType<typeof createAdHocModelCall>>[0] & {
    /** Host-retained task provenance. Not accepted by public request schemas. */
    modelOrigin?: InvocationContext;
  }
) => ReturnType<ReturnType<typeof createAdHocModelCall>>;

/** Authenticated ad-hoc model calls use the same provider quota and usage ledger. */
export function createGovernedAdHocModelCall(
  options: Parameters<typeof createAdHocModelCall>[0] & {
    goalBudget?: GoalModelBudgetResolver;
    quotaGuard: QuotaGuard;
    usageMeter: UsageMeter | null;
    traceSink: TraceSink | null;
    onError?: (message: string) => void;
  }
): GovernedAdHocModelCall {
  const call = createAdHocModelCall({
    ...options,
    onQuota: async (binding) => {
      if (binding.provider.rpmLimit !== null && binding.provider.rpmLimit >= 1)
        await options.quotaGuard.enforceRequest({
          tenantId: binding.model.tenantId,
          subject: `provider:${binding.provider.id}:rpm`,
          limit: binding.provider.rpmLimit,
          windowMs: 60_000
        });
      await enforceTpmGate(options.quotaGuard, binding, options.onError);
      // P12/B04: the same pre-call spend refusal the dispatch path applies.
      await enforceSpendGate(options.quotaGuard, binding, options.onError);
    },
    wrap: (inner, binding, principal, request) => {
      const requestId = governedModelRequestId(request);
      let client: ModelClient = withMonthlyAdmission(
        options.wrap ? options.wrap(inner, binding, principal, request) : inner,
        options.usageMeter,
        binding,
        principal,
        requestId
      );
      if (options.usageMeter)
        client = createMeteredModelClient(
          client,
          // P12/B04: spend charges ride the meter receipt here too.
          createSpendCappedRecorder(
            options.usageMeter,
            options.quotaGuard,
            binding,
            options.onError
          ),
          {
            tenantId: binding.model.tenantId,
            subjectUserId: binding.resourcePrincipal?.userId ?? principal.userId,
            requestId,
            modelCatalogId: binding.model.id,
            modelId: binding.model.modelId,
            routeId: binding.route.id,
            providerId: binding.provider.id,
            protocol: binding.route.protocol
          }
        );
      if (options.traceSink)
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
          { sink: options.traceSink, onError: (message) => options.onError?.(message) }
        );
      const origin = currentModelInvocationOrigin();
      if (origin) {
        // Preserve the caller's independently resolved model/principal; a
        // parent task cannot fund inference under a different local identity.
        if (
          origin.principal.tenantId !== principal.tenantId ||
          origin.principal.subjectKind !== 'user' ||
          origin.principal.subjectId !== principal.userId
        )
          throw new GoalModelBudgetError('goal_token_budget_invalid');
        if (!options.goalBudget || !options.quotaGuard.reservations)
          throw new GoalModelBudgetError('goal_token_budget_unverifiable');
        client = withGoalModelBudget(client, binding, {
          origin,
          resolve: options.goalBudget,
          reservations: options.quotaGuard.reservations
        });
      }
      // Outermost: the same provider tpm accounting the dispatch path uses.
      return createTpmAccountingClient(
        client,
        options.quotaGuard,
        binding,
        options.onError,
        requestId
      );
    }
  });
  return (input) => {
    const { modelOrigin, ...request } = input;
    return modelOrigin
      ? withModelInvocationOrigin(modelOrigin, () => call(request))
      : call(request);
  };
}

/** Shared model-client selection for the API and worker. */
export interface ModelClientCascadeInput {
  /** The governed dispatch client when the catalog authority exists; null otherwise. */
  readonly governed: ModelClient | null;
  /** The YAML models.default block; null disables the direct-provider fallback. */
  readonly configuredProvider: {
    readonly protocol: string;
    readonly baseUrl: string;
    readonly model: string;
    readonly apiKey: string;
    readonly timeoutMs: number;
    readonly maxTokens?: number | undefined;
  } | null;
}

/**
 * B01: the ONE model-client cascade shared by the API and Worker — governed
 * dispatch first, the explicit provider override second. Missing configuration
 * refuses execution while keeping configuration and recovery routes available.
 */
export function assembleModelClient(
  input: ModelClientCascadeInput,
  adapters: {
    readonly anthropic: new (options: {
      baseUrl: string;
      model: string;
      apiKey: string;
      timeoutMs: number;
      maxTokens?: number | undefined;
      id: string;
    }) => ModelClient;
    readonly openai: new (options: {
      baseUrl: string;
      model: string;
      apiKey: string;
      timeoutMs: number;
      maxTokens?: number | undefined;
      id: string;
    }) => ModelClient;
  }
): ModelClient {
  if (input.governed) return input.governed;
  const provider = input.configuredProvider;
  if (provider)
    return provider.protocol === 'anthropic.messages'
      ? new adapters.anthropic({
          baseUrl: provider.baseUrl,
          model: provider.model,
          apiKey: provider.apiKey,
          timeoutMs: provider.timeoutMs,
          ...(provider.maxTokens === undefined ? {} : { maxTokens: provider.maxTokens }),
          id: `provider:${provider.protocol}`
        })
      : new adapters.openai({
          baseUrl: provider.baseUrl,
          model: provider.model,
          apiKey: provider.apiKey,
          timeoutMs: provider.timeoutMs,
          ...(provider.maxTokens === undefined ? {} : { maxTokens: provider.maxTokens }),
          id: `provider:${provider.protocol}`
        });
  return {
    id: 'model-unavailable',
    async generate() {
      throw Object.assign(new Error('尚未连接可用模型，请连接模型后重试。'), {
        code: 'model_not_configured',
        retryable: false
      });
    }
  };
}
