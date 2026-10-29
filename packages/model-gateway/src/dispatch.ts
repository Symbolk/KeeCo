import {
  resolveNativeBinding,
  validateNativeBinding,
  type AuthorizedNativeBinding
} from './native-binding.js';
import { requireDefaultAgentProtocolDeepEqual } from '@keeco/agent-protocol/platform-facilities';
import {
  createContextPackManifest,
  ModelCallBudgetError,
  modelSemanticDigest,
  type ModelClient,
  type ModelGenerateRequest
} from '@keeco/agent-protocol';
import {
  generateWithEmptyCompletionRetry,
  parameterProfileOf,
  parameterProfileDigest,
  resolveModelParameters
} from '@keeco/model-adapters';
import {
  createBoundModelClient,
  resolveAuthorizedModelById,
  type ModelAccessPolicy,
  type ModelPrincipal
} from './resolver.js';
import type { ModelCatalogStore } from './catalog/port.js';
import type { ProviderCredentialResolver } from './credentials.js';
import type { ContextBudgetPolicy } from './context-budget.js';

export type ModelMediaReader = (
  principal: ModelPrincipal,
  source: Parameters<NonNullable<ModelGenerateRequest['resolveMedia']>>[0],
  signal?: AbortSignal
) => ReturnType<NonNullable<ModelGenerateRequest['resolveMedia']>>;
export type ModelOutputWriter = (
  principal: ModelPrincipal,
  response: import('@keeco/agent-protocol').ModelResponse,
  signal?: AbortSignal
) => Promise<import('@keeco/agent-protocol').ModelResponse>;

/**
 * E01 round-5: the production model client for DISPATCHED runs lives in the
 * model-gateway package (moved out of the API assembly) so an independent
 * worker applies the SAME execution rule by importing the core package — the
 * API only assembles dependencies.
 *
 * Per generate():
 * - the principal is the RUN principal from the trusted invocation context,
 *   never the worker identity;
 * - ONE exact catalog resolution covers authorization, quota, adapter and
 *   metering — the bound client never re-resolves;
 * - the sealed model semantics are verified HERE, at the final resolution
 *   before the wire: any route/provider/grant change between dispatch
 *   revalidation and this call refuses with ZERO upstream requests. This
 *   closes the revalidator↔client window without trusting either side alone.
 *
 * An empty or cut-off completion is asked again a bounded number of times;
 * every attempt repeats the resolution, quota and metering above.
 */
export interface DispatchModelClientDeps {
  readonly readMedia?: ModelMediaReader;
  readonly writeOutput?: ModelOutputWriter;
  readonly contextBudget?: ContextBudgetPolicy;
  readonly store: ModelCatalogStore;
  readonly policy: ModelAccessPolicy;
  readonly credentials: ProviderCredentialResolver;
  /** Principal for calls WITHOUT a trusted invocation context (legacy/ad-hoc). */
  readonly fallbackPrincipal: ModelPrincipal;
  /** Default identifier resolution for legacy calls that carry none. */
  readonly resolveDefaultIdentifier: (
    store: ModelCatalogStore,
    principal: ModelPrincipal
  ) => Promise<string>;
  /** Provider quota hook; consumes the SAME single verified resolution. */
  readonly onQuota?: (binding: AuthorizedNativeBinding) => Promise<void>;
  /** Metering/diagnostics wrapper applied to the verified client. */
  readonly wrap?: (
    client: ModelClient,
    binding: AuthorizedNativeBinding,
    principal: ModelPrincipal,
    request: ModelGenerateRequest
  ) => ModelClient;
}

export function createDispatchModelClient(deps: DispatchModelClientDeps): ModelClient {
  const attempt = async (request: ModelGenerateRequest) => {
    const invocation = request.invocation ?? null;
    const principal: ModelPrincipal = invocation
      ? {
          tenantId: invocation.principal.tenantId,
          userId: invocation.principal.subjectId,
          ...(invocation.principal.accountAuthentication
            ? { accountAuthentication: invocation.principal.accountAuthentication }
            : {})
        }
      : deps.fallbackPrincipal;
    if (
      invocation &&
      (!invocation.modelIdentifier ||
        !invocation.modelSemanticDigest ||
        (!invocation.modelCatalogId && !invocation.modelIdentifier.includes('/')))
    ) {
      throw new Error(
        'model_route_drift: dispatched invocation requires sealed model identity and digest; call refused'
      );
    }
    const identifier =
      invocation?.modelIdentifier ?? (await deps.resolveDefaultIdentifier(deps.store, principal));
    const binding = invocation?.modelCatalogId
      ? await resolveAuthorizedModelById(
          deps.store,
          deps.policy,
          principal,
          invocation.modelCatalogId!
        )
      : await resolveNativeBinding(deps.store, deps.policy, principal, identifier);
    if (invocation) {
      if (
        parameterProfileDigest(
          parameterProfileOf(binding.route.protocol, binding.model.protocolCapabilities)
        ) !== invocation.modelParameterProfileDigest
      )
        throw new Error(
          'model_parameter_profile_drift: catalog profile differs from the sealed binding'
        );
      const fresh = modelSemanticDigest({
        identifier,
        modelCatalogId: binding.model.id,
        routeId: binding.route.id,
        providerId: binding.provider.id,
        routeProtocol: binding.route.protocol,
        upstreamModelId: binding.route.upstreamModelId,
        providerBaseUrl: binding.provider.baseUrl
      });
      if (fresh !== invocation.modelSemanticDigest)
        throw new Error(
          `model_route_drift: model ${identifier} resolved to different route/provider semantics than the sealed binding; call refused with zero requests`
        );
    }
    resolveModelParameters(
      parameterProfileOf(binding.route.protocol, binding.model.protocolCapabilities),
      invocation?.modelParameters
    );
    await deps.onQuota?.(binding);
    const inner = createBoundModelClient({
      securityPolicies: deps.store,
      ...(deps.writeOutput
        ? { persistOutput: (response, signal) => deps.writeOutput!(principal, response, signal) }
        : {}),
      ...(deps.readMedia
        ? { resolveMedia: (source, signal) => deps.readMedia!(principal, source, signal) }
        : {}),
      ...(deps.contextBudget ? { contextBudget: deps.contextBudget } : {}),
      binding,
      credentials: deps.credentials,
      validateCurrentBinding: () =>
        validateNativeBinding(deps.store, deps.policy, principal, binding),
      // Fail-closed credential authority (E01 round-3): rotation absorbed;
      // lookup failure, deletion, disablement, cleared credential or
      // tenant/baseUrl drift refuses with zero requests.
      currentProvider: (providerId: string) =>
        deps.store.getProvider(binding.provider.tenantId, providerId)
    });
    const client = deps.wrap ? deps.wrap(inner, binding, principal, request) : inner;
    return client.generate(request);
  };
  return {
    id: 'db:catalog-dispatch',
    generate: (request) => generateWithEmptyCompletionRetry(attempt, request)
  };
}

/**
 * Ad-hoc (non-dispatched) model call for session-user surfaces: the OpenAI-
 * shaped self gateway needs a per-request principal AND identifier, which the
 * ModelClient port deliberately cannot carry — `invocation` is the trusted
 * run context only (absent on ad-hoc calls, and a hand-built one is refused
 * by the sealed-digest guard). This factory exposes resolution + a bound
 * client as a plain function instead: same single verified resolution
 * (authorize → route → provider → credential), no fabricated trust context.
 */
export function createAdHocModelCall(deps: {
  readonly readMedia?: ModelMediaReader;
  readonly writeOutput?: ModelOutputWriter;
  readonly contextBudget?: ContextBudgetPolicy;
  readonly store: ModelCatalogStore;
  readonly policy: ModelAccessPolicy;
  readonly credentials: ProviderCredentialResolver;
  readonly onQuota?: (binding: AuthorizedNativeBinding, principal: ModelPrincipal) => Promise<void>;
  readonly wrap?: (
    client: ModelClient,
    binding: AuthorizedNativeBinding,
    principal: ModelPrincipal,
    request: ModelGenerateRequest
  ) => ModelClient;
}): (input: {
  readonly tenantId: string;
  readonly userId: string;
  readonly modelIdentifier: string;
  /** Trusted transport proof and exact catalog target; no client-selected payer. */
  readonly accountAuthentication?: ModelPrincipal['accountAuthentication'];
  readonly modelCatalogId?: string;
  /** Optional host-sealed route identity for background work. */
  readonly expectedModelFingerprint?: string;
  readonly generate: {
    readonly transcript: unknown[];
    readonly tools: unknown[];
    readonly stream: boolean;
    readonly instructions?: readonly string[];
    readonly signal?: AbortSignal;
    readonly callBudget?: ModelGenerateRequest['callBudget'];
    readonly responseFormat?: ModelGenerateRequest['responseFormat'];
    readonly acceptTruncatedOutput?: ModelGenerateRequest['acceptTruncatedOutput'];
    readonly auditRequestId?: string;
    readonly beforeDispatch?: ModelGenerateRequest['beforeDispatch'];
    readonly beforeInferenceDispatch?: ModelGenerateRequest['beforeInferenceDispatch'];
  };
}) => Promise<{
  termination?: 'max-tokens';
  reasoning?: string;
  toolCalls?: import('@keeco/agent-protocol').ModelToolCall[];
  content?: string | null;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
  modelFingerprint: string;
}> {
  return async (input) => {
    const request = { ...input.generate } as ModelGenerateRequest;
    const budget = input.generate.callBudget
      ? structuredClone(input.generate.callBudget)
      : undefined;
    if (budget) request.callBudget = Object.freeze(budget);
    const guard = input.generate.beforeDispatch;
    if (budget || guard)
      request.beforeDispatch = async (current, signal) => {
        if (!requireDefaultAgentProtocolDeepEqual().deepStrictEqual(current.callBudget, budget))
          throw new ModelCallBudgetError('model_call_budget_changed');
        await guard?.(current, signal);
        if (!requireDefaultAgentProtocolDeepEqual().deepStrictEqual(current.callBudget, budget))
          throw new ModelCallBudgetError('model_call_budget_changed');
      };
    const principal: ModelPrincipal = {
      tenantId: input.tenantId,
      userId: input.userId,
      ...(input.accountAuthentication ? { accountAuthentication: input.accountAuthentication } : {})
    };
    const binding = input.modelCatalogId
      ? await resolveAuthorizedModelById(deps.store, deps.policy, principal, input.modelCatalogId)
      : await resolveNativeBinding(deps.store, deps.policy, principal, input.modelIdentifier);
    const modelFingerprint = modelSemanticDigest({
      identifier: input.modelIdentifier,
      modelCatalogId: binding.model.id,
      routeId: binding.route.id,
      providerId: binding.provider.id,
      routeProtocol: binding.route.protocol,
      upstreamModelId: binding.route.upstreamModelId,
      providerBaseUrl: binding.provider.baseUrl
    });
    if (
      input.expectedModelFingerprint !== undefined &&
      input.expectedModelFingerprint !== modelFingerprint
    )
      throw new Error('model_ad_hoc_binding_changed');
    await deps.onQuota?.(binding, principal);
    const client = createBoundModelClient({
      securityPolicies: deps.store,
      ...(deps.writeOutput
        ? { persistOutput: (response, signal) => deps.writeOutput!(principal, response, signal) }
        : {}),
      ...(deps.readMedia
        ? { resolveMedia: (source, signal) => deps.readMedia!(principal, source, signal) }
        : {}),
      ...(deps.contextBudget ? { contextBudget: deps.contextBudget } : {}),
      binding,
      credentials: deps.credentials,
      validateCurrentBinding: () =>
        validateNativeBinding(deps.store, deps.policy, principal, binding),
      currentProvider: (providerId) => deps.store.getProvider(binding.provider.tenantId, providerId)
    });
    request.contextPack = createContextPackManifest(request, {
      strategyVersion: 'ad-hoc-full-v1'
    });
    const effective = deps.wrap?.(client, binding, principal, request) ?? client;
    const response = await effective.generate(request);
    return {
      ...response,
      modelFingerprint
    };
  };
}
