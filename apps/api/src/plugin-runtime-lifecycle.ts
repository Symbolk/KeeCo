import type { FastifyInstance } from 'fastify';
import { HarnessOperationError, type ManagementOutcome } from '@keeco/harness';
import type { HarnessInstallationService, PluginPlatformStore } from '@keeco/plugin-platform';
import type { PluginPlatformRouteOptions } from './plugin-platform.js';

/** Manage the existing installation through the durable Harness coordinator.
 * No HTTP-owned instance registry or parallel installation state. */
export function registerPluginRuntimeLifecycleRoutes(
  app: FastifyInstance,
  options: {
    service: HarnessInstallationService;
    store: PluginPlatformStore;
    resolveActor: PluginPlatformRouteOptions['resolveActor'];
  }
): void {
  app.post<{ Params: { id: string } }>(
    '/api/v1/plugin-packages/:id/trust',
    async (request, reply) => {
      const actor = await options.resolveActor(request);
      if (!actor.admin) return reply.code(403).send({ code: 'plugin_unauthorized' });
      try {
        await options.service.promoteTrustedPackage(actor, request.params.id);
        return { data: { id: request.params.id, trust: 'trusted' } };
      } catch (error) {
        if (!(error instanceof HarnessOperationError)) throw error;
        return reply.code(errorStatus(error.fact.code)).send({ code: error.fact.code });
      }
    }
  );
  for (const action of ['enable', 'configure', 'disable'] as const) {
    app.post<{ Params: { id: string } }>(
      `/api/v1/plugin-installations/:id/runtime/${action}`,
      async (request, reply) => {
        const actor = await options.resolveActor(request);
        if (!actor.admin) return reply.code(403).send({ code: 'plugin_unauthorized' });
        const installation = await options.store.findInstallation(
          actor.tenantId,
          request.params.id
        );
        if (!installation || installation.revokedAt)
          return reply.code(404).send({ code: 'plugin_not_found' });
        const body = request.body as {
          expectedControlVersion?: unknown;
          configurationAsset?: unknown;
        } | null;
        const key = request.headers['idempotency-key'];
        if (
          typeof key !== 'string' ||
          key.trim().length === 0 ||
          key.length > 256 ||
          !Number.isSafeInteger(body?.expectedControlVersion) ||
          Number(body?.expectedControlVersion) < 1 ||
          (body?.configurationAsset !== undefined && typeof body.configurationAsset !== 'string') ||
          (action === 'configure' && typeof body?.configurationAsset !== 'string') ||
          (action === 'disable' && body?.configurationAsset !== undefined)
        )
          return reply.code(400).send({ code: 'plugin_invalid_request' });
        try {
          const outcome = await options.service[action]({
            installationId: installation.id,
            tenantId: actor.tenantId,
            expectedControlVersion: Number(body!.expectedControlVersion),
            idempotencyKey: key,
            ...(typeof body?.configurationAsset === 'string'
              ? { configurationAsset: body.configurationAsset }
              : {})
          });
          const current = await options.store.findInstallation(actor.tenantId, installation.id);
          const status =
            outcome.kind === 'pending' || outcome.kind === 'restart-required'
              ? 202
              : outcome.kind === 'rejected' || outcome.kind === 'failed'
                ? errorStatus(outcome.fact.code)
                : 200;
          return reply
            .code(status)
            .send({ data: publicOutcome(outcome), controlVersion: current?.controlVersion });
        } catch (error) {
          if (!(error instanceof HarnessOperationError)) throw error;
          return reply
            .code(errorStatus(error.fact.code))
            .send({ code: error.fact.code, phase: error.fact.phase });
        }
      }
    );
  }
}

function errorStatus(code: string): number {
  if (code === 'package-not-found') return 404;
  if (
    [
      'control-version-conflict',
      'owner-stale',
      'instance-not-active',
      'instance-draining'
    ].includes(code)
  )
    return 409;
  if (['permission-revoked', 'policy-rejected', 'expression-not-allowed'].includes(code))
    return 403;
  if (
    [
      'config-invalid',
      'dependency-missing',
      'dependency-conflict',
      'host-incompatible',
      'entry-unresolvable',
      'package-digest-mismatch'
    ].includes(code)
  )
    return 422;
  return 502;
}

function publicOutcome(outcome: ManagementOutcome): unknown {
  if (outcome.kind === 'failed' || outcome.kind === 'rejected')
    return {
      kind: outcome.kind,
      operationId: outcome.operationId,
      fact: {
        code: outcome.fact.code,
        phase: outcome.fact.phase,
        retryable: outcome.fact.retryable,
        ...(outcome.fact.cleanupConfirmed !== undefined
          ? { cleanupConfirmed: outcome.fact.cleanupConfirmed }
          : {})
      }
    };
  if (outcome.kind === 'restart-required') {
    return {
      kind: outcome.kind,
      operationId: outcome.operationId,
      runningVersion: outcome.runningVersion,
      runningPublicationId: outcome.runningPublicationId,
      pendingVersion: outcome.pendingVersion
    };
  }
  return outcome;
}
