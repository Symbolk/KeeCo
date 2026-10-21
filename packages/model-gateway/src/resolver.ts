import {
  createProviderModelClient,
  ProviderHttpError,
  countProviderInput,
  supportsProviderInputCount,
  isLanguageProtocol,
  parameterProfileOf,
  resolveModelParameters
} from '@keeco/model-adapters';
import type { ResolvedModelBinding } from '@keeco/model-adapters';
import { isDeepStrictEqual } from 'node:util';
import {
  validateModelDispatch,
  type ModelClient,
  type ModelGenerateRequest,
  type ModelStreamDelta,
  type ModelResponse
} from '@keeco/agent-protocol';
import type { ModelCatalogStore } from './catalog/port.js';
import type { ModelRecord, ProviderRecord, RouteRecord } from './catalog/types.js';
import { CatalogError } from './catalog/types.js';
import type { AuthorizedNativeBinding } from './native-binding.js';
import { checkModelContextBudget, type ContextBudgetPolicy } from './context-budget.js';
import type { ProviderCredentialResolver } from './credentials.js';
import { checkModelContent, readModelContentPolicy, type ModelSecurityPolicies } from './model-content-policy.js';
import { DEFAULT_GATEWAY_MAX_BODY_BYTES } from './security-policy.js';

/** Who wants the model: a runtime principal is always a concrete tenant user. */
export interface ModelPrincipal {
  readonly accountAuthentication?: import('@keeco/agent-protocol').ExecutionPrincipal['accountAuthentication'];
  readonly tenantId: string;
  readonly userId: string;
}

/** Authorization port: decides whether a principal may use a catalog model. */
export interface ModelAccessPolicy {
  /** Live resource subjects. Membership adds capabilities without changing the caller. */
  subjects?(principal: ModelPrincipal): Promise<readonly ModelPrincipal[]>;
  isEnterpriseResource?(model: ModelRecord): Promise<boolean>;
  canUse(principal: ModelPrincipal, model: ModelRecord): Promise<boolean>;
}

/**
 * Tenant-scoped default policy: platform models (owner null) are open to every
 * tenant user; private models need the owner or a live grant whose subject
 * matches that user or tenant. This is the P03 fixture — P01/P00 may replace it.
 */
export class TenantScopeModelAccessPolicy implements ModelAccessPolicy {
  constructor(
    private readonly store: ModelCatalogStore,
    private readonly resolveSubjects?: (
      principal: ModelPrincipal
    ) => Promise<readonly ModelPrincipal[]>,
    private readonly enterpriseResource?: (model: ModelRecord) => Promise<boolean>,
    private readonly resourceAllowed?: (
      principal: ModelPrincipal,
      model: ModelRecord
    ) => Promise<boolean>
  ) {}

  isEnterpriseResource(model: ModelRecord): Promise<boolean> {
    return this.enterpriseResource?.(model) ?? Promise.resolve(false);
  }

  subjects(principal: ModelPrincipal): Promise<readonly ModelPrincipal[]> {
    return this.resolveSubjects ? this.resolveSubjects(principal) : Promise.resolve([principal]);
  }

  async canUse(principal: ModelPrincipal, model: ModelRecord): Promise<boolean> {
    const subjects = (await this.subjects(principal)).filter(
      (subject) => subject.tenantId === model.tenantId
    );
    if (!subjects.length) return false;
    if (this.resourceAllowed && !(await this.resourceAllowed(principal, model))) return false;
    if (model.ownerUserId === null) return true;
    if (subjects.some((subject) => subject.userId === model.ownerUserId)) return true;
    const grants = await this.store.listGrants(model.tenantId);
    return grants.some(
      (grant) =>
        grant.tenantId === model.tenantId &&
        grant.modelCatalogId === model.id &&
        grant.status === 'active' &&
        subjects.some(
          (subject) =>
            (grant.scope === 'tenant' && grant.subjectId === subject.tenantId) ||
            (grant.scope === 'user' && grant.subjectId === subject.userId)
        )
    );
  }
}

/** The catalog searches only currently authorized memberships; exact UUID wins
 * across all of them. Ambiguous aliases cannot silently select a company. */
export async function modelCandidates(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  principal: ModelPrincipal,
  identifier: string,
  exactOnly = false
): Promise<ModelRecord[]> {
  const subjects = (await policy.subjects?.(principal)) ?? [principal];
  const tenants = [...new Set(subjects.map((subject) => subject.tenantId))];
  const exact = (
    await Promise.all(tenants.map((tenantId) => store.getModel(tenantId, identifier)))
  ).filter((model): model is ModelRecord => model !== null);
  if (exact.length || exactOnly) return exact;
  const matches = (
    await Promise.all(tenants.map((tenantId) => store.findModelsByIdentifier(tenantId, identifier)))
  ).flat();
  const allowed: ModelRecord[] = [];
  for (const model of matches)
    if (model.status === 'enabled' && (await policy.canUse(principal, model))) allowed.push(model);
  if (allowed.length > 1)
    throw new CatalogError('modelhub_invalid_request', 400, 'Select an exact model catalog ID');
  return allowed.length ? allowed : matches;
}

/** A fully resolved, authorized model binding — everything but the credential. */
export interface AuthorizedModelBinding {
  /** Authorized member of the resource owner, for resource billing only. */
  readonly resourcePrincipal?: ModelPrincipal;
  readonly model: ModelRecord;
  readonly route: RouteRecord;
  readonly provider: ProviderRecord;
}

/**
 * Resolve an identifier (public model_id or any legacy id) to an authorized
 * binding: identifier → enabled model → policy check → routes in priority
 * order → provider active with a stored credential. Fails closed with typed
 * errors (404 unknown, 403 unauthorized, 503 no usable route).
 */
export async function resolveAuthorizedModel(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  principal: ModelPrincipal,
  identifier: string,
  protocol?: string
): Promise<AuthorizedModelBinding> {
  // The existing frontend submits the catalog UUID from /models/available,
  // while older callers submit model_id or a legacy alias. An exact catalog
  // identity takes precedence so a coincidental alias cannot redirect it.
  const matches = await modelCandidates(store, policy, principal, identifier);
  const enabled = matches.filter((model) => model.status === 'enabled');
  if (enabled.length === 0)
    throw new CatalogError('modelhub_not_found', 404, `model ${identifier} not found`);
  const model = await firstAuthorized(enabled, policy, principal);
  if (!model)
    throw new CatalogError(
      'model_not_authorized',
      403,
      `model ${identifier} exists but is not available to this user`
    );
  return resolveModelRoute(
    store,
    model,
    protocol,
    await resourcePrincipalOf(policy, principal, model)
  );
}

/** Exact catalog selection for publication and execution; aliases are not identities. */
export async function resolveAuthorizedModelById(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  principal: ModelPrincipal,
  catalogId: string
): Promise<AuthorizedModelBinding> {
  const model = (await modelCandidates(store, policy, principal, catalogId, true))[0];
  if (!model || model.status !== 'enabled' || !(await policy.canUse(principal, model))) {
    throw new CatalogError('modelhub_not_found', 404, 'Model not found');
  }
  return resolveModelRoute(
    store,
    model,
    undefined,
    await resourcePrincipalOf(policy, principal, model)
  );
}

async function resourcePrincipalOf(
  policy: ModelAccessPolicy,
  principal: ModelPrincipal,
  model: ModelRecord
): Promise<ModelPrincipal | undefined> {
  const subjects = (await policy.subjects?.(principal)) ?? [principal];
  const subject = subjects.find((member) => member.tenantId === model.tenantId);
  if (!subject)
    throw new CatalogError(
      'model_not_authorized',
      403,
      'Resource membership is no longer available'
    );
  return subject.tenantId === principal.tenantId && subject.userId === principal.userId
    ? undefined
    : { tenantId: subject.tenantId, userId: subject.userId };
}

async function resolveModelRoute(
  store: ModelCatalogStore,
  model: ModelRecord,
  protocol?: string,
  resourcePrincipal?: ModelPrincipal
): Promise<AuthorizedModelBinding> {
  const routes = (await store.listRoutes(model.tenantId, model.id)).filter(
    (route) => route.status === 'enabled'
  );
  const configuredProtocols = [...new Set(routes.map((route) => route.protocol))].sort();
  for (const route of routes) {
    const provider = await store.getProvider(model.tenantId, route.providerId);
    if (!provider) continue;
    if (provider.status !== 'active') continue;
    if (!provider.credentialRef) continue;
    if (
      protocol
        ? !compatibleNativeProtocol(protocol, route.protocol)
        : !isLanguageProtocol(route.protocol)
    )
      continue;
    return { model, route, provider, ...(resourcePrincipal ? { resourcePrincipal } : {}) };
  }
  const protocolMismatch =
    protocol &&
    configuredProtocols.length > 0 &&
    !configuredProtocols.some((configured) => compatibleNativeProtocol(protocol, configured));
  const publicDetails = protocolMismatch
    ? {
        reason: 'protocol_mismatch',
        requiredProtocol: protocol,
        configuredProtocols
      }
    : undefined;
  throw new CatalogError(
    protocolMismatch ? 'model_protocol_mismatch' : 'model_route_unavailable',
    protocolMismatch ? 400 : 503,
    `model ${model.modelId} has no enabled route to an active credentialed provider`,
    publicDetails
  );
}

/** These two names share the same wire protocol; no other implicit translation. */
export function compatibleNativeProtocol(ingress: string, upstream: string): boolean {
  return (
    ingress === upstream ||
    (['openai.chat', 'ark.chat'].includes(ingress) &&
      ['openai.chat', 'ark.chat'].includes(upstream))
  );
}

async function firstAuthorized(
  models: readonly ModelRecord[],
  policy: ModelAccessPolicy,
  principal: ModelPrincipal
): Promise<ModelRecord | null> {
  for (const model of models) {
    if (await policy.canUse(principal, model)) return model;
  }
  return null;
}

export interface DatabaseModelClientDeps {
  readonly contextBudget?: ContextBudgetPolicy;
  readonly store: ModelCatalogStore;
  readonly policy: ModelAccessPolicy;
  readonly credentials: ProviderCredentialResolver;
  readonly principal: ModelPrincipal;
  readonly identifier: string;
  readonly timeoutMs?: number;
  readonly maxTokens?: number;
}

/**
 * ModelClient bound to database model assets. Every generate() call re-resolves
 * catalog → authorization → route → provider, then decrypts the credential
 * exactly at the adapter boundary — the plaintext never appears in the binding,
 * the transcript, events, or error messages. Adapters are constructed fresh per
 * call, so route/provider/credential edits take effect without restarts.
 */
export function createDatabaseModelClient(deps: DatabaseModelClientDeps): ModelClient {
  return {
    id: `db:${deps.identifier}`,
    async generate(request: ModelGenerateRequest): Promise<ModelResponse> {
      const binding = await resolveAuthorizedModel(
        deps.store,
        deps.policy,
        deps.principal,
        deps.identifier
      );
      return createBoundModelClient({
        securityPolicies: deps.store,
        ...(deps.contextBudget ? { contextBudget: deps.contextBudget } : {}),
        binding,
        credentials: deps.credentials,
        validateCurrentBinding: () =>
          validateAuthorizedModelBinding(deps.store, deps.policy, deps.principal, binding),
        currentProvider: (providerId) =>
          deps.store.getProvider(binding.provider.tenantId, providerId),
        ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
        ...(deps.maxTokens !== undefined ? { maxTokens: deps.maxTokens } : {})
      }).generate(request);
    }
  };
}

export interface BoundModelClientDeps {
  readonly securityPolicies?: ModelSecurityPolicies;
  readonly resolveMedia?: ModelGenerateRequest['resolveMedia'];
  readonly persistOutput?: (
    response: ModelResponse,
    signal?: AbortSignal
  ) => Promise<ModelResponse>;
  readonly contextBudget?: ContextBudgetPolicy;
  /** An already-authorized resolution — typically just revalidated for dispatch. */
  readonly binding: AuthorizedNativeBinding;
  readonly credentials: ProviderCredentialResolver;
  /** Recheck the selected model/route and grant before extra counting and generation transmissions. */
  readonly validateCurrentBinding?: () => Promise<void>;
  /**
   * Reads the CURRENT provider row per call, for the CREDENTIAL only (E01).
   * When configured it is the authority and fails closed: a rotated key keeps
   * working, but a failed lookup, a removed or disabled provider, a missing
   * credential, or a row that drifted from the sealed binding (tenant,
   * baseUrl) refuses the call with ZERO external requests — never a silent
   * fallback to the pinned snapshot key, and never a fresh credential sent to
   * a stale address. Protocol/upstream semantics stay pinned to the verified
   * resolution; drift between them is the dispatch revalidator's job (digest
   * compare, refuse — never reroute). Absent: the pinned record is the
   * authority (trusted-local profile with no live store).
   */
  readonly currentProvider?: (providerId: string) => Promise<ProviderRecord | null>;
  readonly timeoutMs?: number;
  readonly maxTokens?: number;
}

/** Revalidate the exact selected records; never pick a replacement route after preflight. */
export async function validateAuthorizedModelBinding(
  store: ModelCatalogStore,
  policy: ModelAccessPolicy,
  principal: ModelPrincipal,
  binding: AuthorizedModelBinding
): Promise<void> {
  const [model, route] = await Promise.all([
    store.getModel(binding.model.tenantId, binding.model.id),
    store.getRoute(binding.model.tenantId, binding.route.id)
  ]);
  if (!model || model.status !== 'enabled' || !(await policy.canUse(principal, model)))
    throw new CatalogError(
      'model_not_authorized',
      403,
      'Selected model authorization is no longer available'
    );
  if (!route || route.status !== 'enabled')
    throw new CatalogError(
      'model_route_unavailable',
      503,
      'Selected model route is no longer available'
    );
  for (const key of [
    'providerId',
    'ownerUserId',
    'contextLength',
    'maxOutputTokens',
    'protocolCapabilities'
  ] as const)
    if (!isDeepStrictEqual(model[key], binding.model[key]))
      throw new CatalogError(
        'model_revision_drift',
        409,
        'Selected model changed during input counting'
      );
  for (const key of [
    'modelCatalogId',
    'providerId',
    'protocol',
    'upstreamModelId',
    'protocolCapabilities'
  ] as const)
    if (!isDeepStrictEqual(route[key], binding.route[key]))
      throw new CatalogError(
        'model_revision_drift',
        409,
        'Selected model route changed during input counting'
      );
}

/**
 * E01 fail-closed credential read of the current provider row. Rotation is
 * absorbed; authority loss and drift refuse. Failure text is generic — no key
 * material, no database detail.
 */
export async function currentProviderOrFail(
  read: (providerId: string) => Promise<ProviderRecord | null>,
  binding: Pick<AuthorizedModelBinding, 'provider'>
): Promise<ProviderRecord> {
  let current: ProviderRecord | null;
  try {
    current = await read(binding.provider.id);
  } catch {
    throw new CatalogError(
      'modelhub_unavailable',
      503,
      'current provider lookup failed; model call refused (fail closed)'
    );
  }
  if (!current) {
    throw new CatalogError(
      'model_route_unavailable',
      503,
      `provider ${binding.provider.id} no longer exists; model call refused (fail closed)`
    );
  }
  if (current.status !== 'active') {
    throw new CatalogError(
      'model_route_unavailable',
      503,
      `provider ${binding.provider.id} is not active; model call refused (fail closed)`
    );
  }
  const drift: string[] = [];
  if (current.tenantId !== binding.provider.tenantId) drift.push('tenantId');
  if (current.baseUrl !== binding.provider.baseUrl) drift.push('baseUrl');
  for (const key of ['ownerUserId', 'rpmLimit', 'tpmLimit', 'spendLimitMicros'] as const)
    if (current[key] !== binding.provider[key]) drift.push(key);
  if (drift.length > 0) {
    throw new CatalogError(
      'model_route_unavailable',
      503,
      `provider ${binding.provider.id} drifted from the authorized binding (${drift.join('/')}); model call refused (fail closed)`
    );
  }
  return current;
}

/**
 * E01 single-resolution client: the adapter is built from a PRE-RESOLVED
 * AuthorizedModelBinding — no second route selection. Provider counting adds
 * a recheck of these exact catalog records and grants before each transmission;
 * drift refuses instead of switching routes. Route/upstream/baseUrl semantics
 * stay pinned. The credential is (re)read at each call boundary, so rotation keeps
 * working without ever touching the binding semantics — and losing the
 * credential authority refuses instead of replaying the old key.
 */
export function createBoundModelClient(deps: BoundModelClientDeps): ModelClient {
  const { binding } = deps;
  return {
    id: `bound:${binding.model.modelId}`,
    async generate(request: ModelGenerateRequest): Promise<ModelResponse> {
      const readPolicy = () => deps.securityPolicies
        ? readModelContentPolicy(deps.securityPolicies, binding.model.tenantId)
        : Promise.resolve(undefined);
      let contentPolicy = await readPolicy();
      const deltas: ModelStreamDelta[] = [];
      let deltaBytes = 0;
      const profile = parameterProfileOf(
        binding.route.protocol,
        binding.model.protocolCapabilities
      );
      const selections = resolveModelParameters(profile, request.invocation?.modelParameters);
      if (request.responseFormat && request.invocation)
        throw new Error('model_ad_hoc_format_requires_unclaimed_call');
      const providerOptions = async (): Promise<ResolvedModelBinding> => {
        const provider = deps.currentProvider
          ? await currentProviderOrFail(deps.currentProvider, binding)
          : binding.provider;
        const apiKey = deps.credentials.resolve(provider);
        return {
          ...(request.responseFormat || request.invocation?.modelGenerationParameters
            ? {
                generationParameters: request.responseFormat
                  ? { responseFormat: request.responseFormat }
                  : request.invocation!.modelGenerationParameters!
              }
            : {}),
          ...(profile
            ? { parameters: { protocol: binding.route.protocol, profile, selections } }
            : {}),
          // Messages requires a request output allowance even when a personal
          // endpoint exposes no model metadata. This is not model capacity.
          ...('kind' in binding && binding.route.protocol === 'anthropic.messages'
            ? { requestedOutputTokens: 8192 }
            : {}),
          protocol: binding.route.protocol,
          baseUrl: binding.provider.baseUrl,
          model: binding.route.upstreamModelId,
          ...(binding.model.maxOutputTokens
            ? { modelOutputCapacity: binding.model.maxOutputTokens }
            : {}),
          apiKey,
          ...(deps.timeoutMs !== undefined ? { timeoutMs: deps.timeoutMs } : {}),
          ...(deps.maxTokens !== undefined ? { maxTokens: deps.maxTokens } : {}),
          modelId: binding.model.modelId,
          ...(binding.route.id ? { routeId: binding.route.id } : {}),
          tenantId: binding.model.tenantId
        };
      };
      const guarded = (
        current: ModelGenerateRequest,
        assertInput: (request: ModelGenerateRequest) => void
      ): ModelGenerateRequest => {
        const beforeDispatch = current.beforeDispatch;
        return {
          ...current,
          ...(deps.resolveMedia ? { resolveMedia: deps.resolveMedia } : {}),
          mediaProviderId: binding.provider.id,
          beforeDispatch: async (next, signal) => {
            assertInput(next);
            await deps.validateCurrentBinding?.();
            for (const entry of current.transcript)
              for (const part of entry.contentParts ?? [])
                if ('source' in part && part.source?.kind === 'attachment') {
                  if (!deps.resolveMedia) throw new Error('model_attachment_reader_unavailable');
                  await deps.resolveMedia(part.source, signal);
                }
            if (beforeDispatch) await beforeDispatch(next, signal);
            else {
              const withoutValidator = { ...next };
              delete withoutValidator.beforeDispatch;
              await validateModelDispatch(withoutValidator, signal);
            }
            assertInput(next);
            contentPolicy = await readPolicy();
            if (contentPolicy?.dlpEnabled && next.transcript.some((entry) =>
              entry.contentParts?.some((part) => part.type !== 'text')))
              throw new ProviderHttpError('model_dlp_transport_unsupported', 403, 'Model content policy requires inspectable text input and output');
            if (contentPolicy) checkModelContent(contentPolicy, {
              transcript: next.transcript, tools: next.tools, instructions: next.instructions
            }, 'input');
          }
        };
      };
      const countingEnabled =
        supportsProviderInputCount(binding.route.protocol) &&
        (deps.contextBudget?.providerCountingBaseUrls ?? []).some(
          (base) => base.replace(/\/+$/, '') === binding.provider.baseUrl.replace(/\/+$/, '')
        );
      const assertBudgetInput = await checkModelContextBudget(
        request,
        binding,
        deps.contextBudget,
        countingEnabled
          ? async (signal, assertInput) => {
              const options = await providerOptions();
              assertInput(request);
              return countProviderInput(options, guarded({ ...request, signal }, assertInput));
            }
          : undefined
      );
      const adapter = createProviderModelClient(await providerOptions());
      assertBudgetInput(request);
      const response = await adapter.generate(guarded({
        ...request,
        onDelta: (delta) => {
          if (!contentPolicy?.dlpEnabled) { request.onDelta?.(delta); return; }
          deltaBytes += Buffer.byteLength(JSON.stringify(delta));
          if (deltaBytes > DEFAULT_GATEWAY_MAX_BODY_BYTES)
            throw new ProviderHttpError('provider_response_too_large', 502, 'Model response exceeds content policy inspection limit');
          deltas.push(structuredClone(delta));
        }
      }, assertBudgetInput));
      const outputPolicy = deps.securityPolicies
        ? await readModelContentPolicy(deps.securityPolicies, binding.model.tenantId, response.usage)
        : undefined;
      if (outputPolicy) {
        if (outputPolicy.dlpEnabled && response.contentParts?.some((part) => part.type !== 'text'))
          throw new ProviderHttpError('model_dlp_transport_unsupported', 403, 'Model content policy requires inspectable text input and output', response.usage);
        checkModelContent(outputPolicy, response, 'output', response.usage);
        for (const text of [response.content, response.reasoning,
          deltas.map((delta) => delta.text ?? '').join(''),
          deltas.map((delta) => delta.reasoning ?? '').join(''),
          ...response.toolCalls.map((call) => call.arguments)])
          if (text) checkModelContent(outputPolicy, text, 'output', response.usage);
      }
      if (request.callBudget) {
        const usage = response.usage;
        const outputAllowance =
          request.callBudget.outputReservationTokens ?? request.callBudget.maxOutputTokens;
        const valid =
          usage &&
          [usage.promptTokens, usage.completionTokens, usage.totalTokens].every(
            (value) => Number.isSafeInteger(value) && value >= 0
          ) &&
          usage.promptTokens > 0 &&
          usage.completionTokens > 0 &&
          usage.totalTokens >= usage.promptTokens + usage.completionTokens;
        if (
          !valid ||
          usage.promptTokens > request.callBudget.maxInputTokens ||
          usage.completionTokens > outputAllowance ||
          usage.totalTokens >
            (request.callBudget.outputReservationTokens !== undefined
              ? request.callBudget.maxInputTokens
              : request.callBudget.maxInputTokens + outputAllowance)
        )
          throw new ProviderHttpError(
            'provider_invalid_response',
            502,
            valid
              ? 'Bounded model call exceeded reserved usage'
              : 'Bounded model call has no valid usage receipt',
            valid ? usage : undefined
          );
      }
      let result: ModelResponse;
      try {
        result = deps.persistOutput ? await deps.persistOutput(response, request.signal) : response;
      } catch {
        throw new ProviderHttpError(
          'provider_invalid_response',
          502,
          'Model media output could not be persisted',
          response.usage
        );
      }
      request.signal?.throwIfAborted();
      for (const delta of deltas) request.onDelta?.(delta);
      return result;
    }
  };
}
