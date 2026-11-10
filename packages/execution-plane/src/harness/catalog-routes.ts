/**
 * Database provider catalog ↔ DSH governed LLM routes (handoff B04, C08).
 *
 * Every catalog provider row becomes one adapter route (`catalog:<id>`) on
 * the process's harness generation, and every route dispatches through the
 * SAME governed ModelClient the KeeCo run loop uses — one authorization,
 * quota, metering and trace pipeline for native `ctx.llm` calls and Run
 * calls alike (C08.3/C08.4). Credentials never leave the governed client:
 * the mapping carries only route identity and display names (C08.7).
 */

import type { ProviderRecord } from '@keeco/model-gateway';
import type { ExecutionBinding, ModelClient } from '@keeco/agent-runtime';
import { invocationOf, isBindingIntact } from '@keeco/agent-runtime';
import type { RunLedgerPort } from '@keeco/harness';
import type { GovernedInvocationResolver, GovernedRouteRegistration } from './bootstrap.js';

/**
 * The lean run facts the trusted resolver needs (R03.1): identity scope and
 * the sealed execution binding. Entries already holding a full run store
 * adapt trivially; the worker satisfies it with one targeted query.
 */
export interface RunBindingReader {
  loadRunBinding(runId: string): Promise<{
    readonly tenantId: string;
    readonly workspaceId: string;
    readonly binding: ExecutionBinding | null;
  } | null>;
}

/** Route id for one catalog provider row — stable across process restarts. */
export function catalogRouteId(providerId: string): string {
  return `catalog:${providerId}`;
}

/** The catalog provider id behind a route id, when it is a catalog route. */
export function providerIdOfRoute(routeId: string): string | undefined {
  return routeId.startsWith('catalog:') ? routeId.slice('catalog:'.length) : undefined;
}

/**
 * Build the fixed mapping from the tenant's provider rows. Only active,
 * non-deleted rows (the store already filters deleted) become routes; the
 * caller passes the store's ProviderRecord list verbatim.
 */
export function buildCatalogRouteMapping(
  providers: readonly ProviderRecord[]
): Pick<GovernedRouteRegistration, 'routes'> {
  const routes: Record<string, { name: string }> = {};
  for (const provider of providers) {
    routes[catalogRouteId(provider.id)] = { name: provider.name };
  }
  return { routes };
}

/**
 * The governed client factory for catalog routes: ONE governed client
 * instance serves every route — per-call authorization, model resolution and
 * credential selection happen inside it from the trusted invocation context,
 * so the adapter never re-selects a provider or model (C08.4).
 */
export function governedCatalogClientFactory(client: ModelClient): (route: string) => ModelClient {
  return () => client;
}

/** Complete registration payload for {@link HarnessBootstrap.registerGovernedRoutes}. */
export function catalogRouteRegistration(
  providers: readonly ProviderRecord[],
  client: ModelClient,
  resolveInvocation?: GovernedInvocationResolver,
  historyProjection?: import('./models.js').GovernedHistoryProjection
): GovernedRouteRegistration {
  return {
    routes: buildCatalogRouteMapping(providers).routes,
    clientFor: governedCatalogClientFactory(client),
    ...(resolveInvocation ? { resolveInvocation } : {}),
    ...(historyProjection ? { historyProjection } : {})
  };
}

/** Owned and cross-tenant routes keep their sealed ids without registering other owners' provider names. */
export function boundCatalogRouteRegistration(
  providers: readonly ProviderRecord[],
  client: ModelClient,
  resolveInvocation: GovernedInvocationResolver,
  historyProjection?: import('./models.js').GovernedHistoryProjection
): GovernedRouteRegistration {
  return {
    ...catalogRouteRegistration(
      providers.filter((provider) => provider.ownerUserId == null),
      client,
      resolveInvocation,
      historyProjection
    ),
    boundNamespace: 'catalog:'
  };
}

/** Route an already sealed Run directly; its resource may belong to a different authorized tenant. */
export function boundRunModelOptions(binding: ExecutionBinding | null) {
  const model = binding?.model;
  if (!binding || !model?.providerId || !model.identifier || !isBindingIntact(binding)) return null;
  return { provider: catalogRouteId(model.providerId), model: model.identifier };
}

/**
 * R03.1 trusted session→invocation resolver for catalog routes: the DSH
 * session resolves through the R04 mapping to its KeeCo run, and the run's
 * sealed execution binding supplies EVERY identity fact — principal, exact
 * catalog model, semantic/parameter digests. The invocation's call id is the
 * R04 durable dispatch identity, and its attempt id reuses the recorded
 * correlation's attempt, so metering and the ledger name the same call.
 *
 * Returns null (→ the adapter refuses) when the session is unmapped, the run
 * has no sealed model binding, or the requested route is not the bound
 * model's catalog route — identity is never taken from the request, and a
 * mismatched route never silently re-selects a model.
 */
export function catalogInvocationResolver(input: {
  readonly ledger: RunLedgerPort;
  readonly runs: RunBindingReader;
  readonly nativeModelDispatch?: boolean;
}): GovernedInvocationResolver {
  return async (request) => {
    if (request.sessionId === null) return null;
    const ownership = await input.ledger.resolveRunForSession(request.sessionId);
    if (!ownership) return null;
    const run = await input.runs.loadRunBinding(ownership.runId);
    const binding = run?.binding ?? null;
    if (!run || !binding?.model || !isBindingIntact(binding) || run.tenantId !== ownership.tenantId)
      return null;
    if (request.provider !== catalogRouteId(binding.model.providerId)) return null;
    const correlation = (
      await input.ledger.loadCorrelations(ownership.runId, [request.callId])
    ).find((row) => row.callId === request.callId);
    if (
      !correlation ||
      correlation.kind !== 'model' ||
      correlation.writerFence !== ownership.writerFence ||
      correlation.dispatchState !== 'in-flight' ||
      correlation.receipt ||
      correlation.providerOrTool !== request.provider ||
      correlation.modelInput?.request.provider !== request.provider ||
      correlation.modelInput.request.model !== request.model ||
      correlation.modelInput.request.sessionId !== request.sessionId
    )
      return null;
    const native = input.nativeModelDispatch
      ? await input.ledger.readModelDispatch?.(ownership, request.callId)
      : undefined;
    if (
      input.nativeModelDispatch &&
      (!native ||
        native.bindingDigest !== binding.closureDigest ||
        native.correlation.attemptId !== correlation?.attemptId ||
        native.correlation.providerOrTool !== request.provider ||
        native.correlation.modelInput?.request.model !== request.model)
    )
      return null;
    const invocation = invocationOf(
      {
        run: {
          binding,
          id: ownership.runId,
          tenantId: run.tenantId,
          workspaceId: run.workspaceId
        },
        call: { id: request.callId },
        command: { capabilityId: 'model.generate' }
      },
      {
        id: correlation.attemptId,
        generation: native?.generation ?? 1
      }
    );
    return native
      ? {
          ...invocation,
          nativeModelDispatch: {
            kind: 'native-model-dispatch',
            runtimeSessionId: ownership.runtimeSessionId,
            writerFence: ownership.writerFence,
            requestDigest: native.correlation.modelInput!.requestDigest
          }
        }
      : invocation;
  };
}

/**
 * B08: a run's sealed model binding → DSH AgentOptions (provider route +
 * exact model id). The provider route is the catalog route of the bound
 * model's provider row; the model id is the catalog row's modelId. Absent
 * binding or unknown catalog row returns null — the caller stays on the
 * legacy loop rather than guessing a route (I-12 either/or preserved).
 */
export function boundModelToAgentOptions(
  bound:
    | {
        readonly modelCatalogId?: string | null;
        readonly providerId?: string;
        readonly identifier?: string;
      }
    | null
    | undefined,
  catalog: {
    getModel(tenantId: string, id: string): Promise<{ providerId: string; modelId: string } | null>;
  },
  tenantId: string
): Promise<{ readonly provider: string; readonly model: string } | null> {
  if (bound?.modelCatalogId === null && bound.providerId && bound.identifier)
    return Promise.resolve({ provider: catalogRouteId(bound.providerId), model: bound.identifier });
  if (!bound?.modelCatalogId) return Promise.resolve(null);
  return catalog.getModel(tenantId, bound.modelCatalogId).then((row) =>
    row
      ? {
          provider: catalogRouteId(row.providerId),
          model: bound.identifier ?? bound.modelCatalogId!
        }
      : null
  );
}
