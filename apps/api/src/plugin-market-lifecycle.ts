import type { CordisNativeManagement } from './cordis-native-management.js';
import { HarnessOperationError } from '@keeco/harness';
import {
  cordisInstalledPackage,
  cordisIdentity,
  type CordisCatalogReader
} from './cordis-plugin-views.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { PgStandardMarketStore, type StandardMarketStore } from './standard-market-store.js';
import { isEntityId } from '@keeco/ids';
import {
  StandardPluginError,
  PluginPlatformError,
  type StandardActor,
  type StandardPluginService
} from '@keeco/plugin-platform';
import {
  allowedQuery,
  assertTenantContext,
  digestOf,
  marketProblem,
  type MarketErrorCode,
  idempotencyKey,
  MarketError,
  marketFail,
  newId,
  readJsonObjectBody,
  requireString
} from './plugin-market-shared.js';
import {
  boundStandardPackage,
  standardControlDigest,
  standardMarketActor,
  standardMarketPackage,
  standardPackageId,
  standardReleaseHandle,
  type StandardMarketSnapshot
} from './plugin-market-standard.js';

/**
 * The plugin lifecycle surface (packages / installations / activations /
 * configurations / remote), ported from the legacy pluginruntime transport
 * plus the market-plane dual-mode branches. Standard MCP packages use the
 * durable StandardPluginService and its resource owner for synchronous
 * installation and activation. Unbound legacy market releases, timed leases,
 * generic installation queues, and configuration definitions remain explicitly
 * unavailable; this adapter never acknowledges a fabricated execution.
 */

export interface MarketLifecycleOptions {
  cordis?: CordisCatalogReader;
  nativeManagement?: CordisNativeManagement | null;
  authorizeNative?: (request: FastifyRequest) => Promise<boolean>;
  pool?: Pool;
  management?: StandardMarketStore;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
  standard?: StandardPluginService | null;
  isOwnedReady?: (resourceId: string) => boolean;
  isSkillReady?: (tenantId: string, revisionId: string) => Promise<boolean>;
}

function standardError(error: StandardPluginError): MarketError {
  if (error.code === 'unauthorized') return marketFail.denied();
  if (error.code === 'not_found') return marketFail.notFound();
  if (error.code === 'invalid_package') return marketFail.invalid(error.message);
  if (error.code === 'owner_unavailable' || error.code === 'asset_unavailable')
    return new MarketError(503, 'plugin_market_unavailable', error.message);
  if (error.code === 'activation_failed' || error.code === 'release_failed')
    return new MarketError(503, 'plugin_activation_operation_unavailable', error.message);
  return marketFail.conflict(error.message);
}

function standardOperation(snapshot: StandardMarketSnapshot, reused = false) {
  const item = standardMarketPackage(snapshot, () => false);
  return {
    operationHandle: item.operationHandle,
    installationHandle: item.installationHandle,
    releaseHandle: item.evidence.releaseHandle,
    scope: item.scope,
    state: 'succeeded',
    currentStep: 'succeeded',
    progress: 100,
    reused,
    retryable: false,
    attemptCount: 1,
    evidence: { packageDigest: snapshot.revision.digest },
    createdAt: snapshot.installation.createdAt,
    updatedAt: snapshot.installation.updatedAt
  };
}

const standardActor = (actor: { tenantId: string; userId: string }): StandardActor => ({
  tenantId: actor.tenantId,
  subjectId: actor.userId,
  subjectKind: 'user'
});

const standardOperationHandle = (value: string): { id: string; version: number } | null => {
  const match = /^standard:([0-9a-f-]{36}|pi_[0-9a-f-]{36}):(\d+)$/.exec(value);
  if (!match) return null;
  if (!isEntityId(match[1]) && !/^pi_[0-9a-f-]{36}$/.test(match[1]!)) return null;
  const version = Number(match[2]);
  return Number.isSafeInteger(version) && version > 0 ? { id: match[1]!, version } : null;
};

interface StandardCommandRow extends QueryResultRow {
  request_digest: string;
  installation_id: string;
  state: 'claimed' | 'succeeded' | 'failed';
  response: Record<string, unknown> | null;
}

function replayStandardCommand(
  row: StandardCommandRow,
  requestDigest: string,
  installationId: string
): Record<string, unknown> {
  if (row.request_digest !== requestDigest || row.installation_id !== installationId)
    throw marketFail.conflict('The idempotency key belongs to another activation request.');
  if (row.state === 'succeeded' && row.response) return { ...row.response, reused: true };
  if (row.state === 'failed')
    throw marketFail.conflict('The prior activation failed; recover it before a new request.');
  throw marketFail.conflict('The prior activation has not settled; inspect the installation.');
}

async function existingStandardCommand(
  store: StandardMarketStore,
  tenantId: string,
  key: string,
  requestDigest: string,
  installationId: string
) {
  const row = await store.command(tenantId, key);
  return row ? replayStandardCommand(row, requestDigest, installationId) : null;
}
async function claimStandardCommand(
  store: StandardMarketStore,
  tenantId: string,
  key: string,
  requestDigest: string,
  installationId: string,
  expectedControlVersion: number
) {
  if (await store.claim(tenantId, key, requestDigest, installationId, expectedControlVersion))
    return null;
  return existingStandardCommand(store, tenantId, key, requestDigest, installationId);
}

export function registerPluginMarketLifecycle(
  app: FastifyInstance,
  options: MarketLifecycleOptions
): void {
  // Encapsulated scope: MarketError renders the legacy problem envelope here.
  void app.register(async (scope) => {
    // The bundle import contract carries a vendor ZIP content type; without a
    // parser Fastify answers 415 before the handler's content-type guard and
    // honest 503 branch can run. Buffer-parse it and let the handler judge.
    scope.addContentTypeParser(
      'application/vnd.tlaic.plugin-bundle+zip',
      { parseAs: 'buffer' },
      (_request, body, done) => done(null, body)
    );
    scope.setErrorHandler((error, request, reply) => {
      if (error instanceof HarnessOperationError)
        return marketProblem(
          reply,
          request,
          new MarketError(
            error.fact.code === 'control-version-conflict' ? 409 : 422,
            'plugin_market_conflict',
            `${error.fact.code} (${error.fact.phase})`
          )
        );
      if (error instanceof PluginPlatformError)
        return marketProblem(
          reply,
          request,
          new MarketError(
            error.code === 'plugin_not_found' ? 404 : 409,
            'plugin_market_conflict',
            error.message
          )
        );
      if (error instanceof MarketError) return marketProblem(reply, request, error);
      if (error instanceof StandardPluginError)
        return marketProblem(reply, request, standardError(error));
      throw error;
    });
    const { authorize, resolveActor } = options;
    const pool = options.pool!;
    const management = options.management ?? new PgStandardMarketStore(pool);
    const isOwnedReady = options.isOwnedReady ?? (() => false);
    const describeStandard = async (snapshot: StandardMarketSnapshot) => {
      const ready = new Set<string>();
      for (const acquisition of snapshot.control.acquisitions) {
        const component = snapshot.revision.components.find(
          (c) => c.id === acquisition.componentId
        );
        if (
          component?.kind === 'agent-skill' &&
          acquisition.resourceId &&
          !acquisition.released &&
          (await options.isSkillReady?.(snapshot.installation.tenantId, acquisition.resourceId))
        )
          ready.add(acquisition.resourceId);
      }
      return standardMarketPackage(snapshot, (id) => ready.has(id) || isOwnedReady(id));
    };

    const requirePermission = async (
      request: FastifyRequest,
      permission: string
    ): Promise<{ tenantId: string; userId: string }> => {
      const actor = resolveActor(request);
      if (!actor)
        throw new MarketError(
          401,
          'plugin_market_permission_denied',
          'Authentication is required.'
        );
      assertTenantContext(request, actor.tenantId);
      if (!(await authorize(actor, permission))) throw marketFail.denied();
      return actor;
    };

    const requireNative = async (request: FastifyRequest) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.nativeManagement) throw marketFail.notConfigured();
      if (!(await options.authorizeNative?.(request))) throw marketFail.denied();
      return { actor, native: options.nativeManagement };
    };
    const notConfigured = (code: MarketErrorCode, message: string): MarketError =>
      new MarketError(503, code, message);

    // ------------------------------------------------------------- installable
    scope.get('/api/v1/plugin-market/installable', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (options.cordis) {
        const rows = options.nativeManagement
          ? await options.nativeManagement.installable(actor)
          : [];
        const revisions = options.standard
          ? await options.standard.listRevisions(standardActor(actor))
          : [];
        return reply.send({
          data: [
            ...rows,
            ...revisions
              .filter(
                (row) =>
                  row.components.length > 0 &&
                  row.components.every((component) =>
                    ['mcp-server', 'agent-skill'].includes(component.kind)
                  )
              )
              .map((row) => ({
                releaseHandle: standardReleaseHandle(row.packageId),
                packageKey: row.packageKey,
                name:
                  typeof row.originalManifest['name'] === 'string'
                    ? row.originalManifest['name']
                    : row.packageKey,
                description:
                  typeof row.originalManifest['description'] === 'string'
                    ? row.originalManifest['description']
                    : ''
              }))
          ]
        });
      }
      if (!options.standard) return reply.send({ data: [] });
      const rows = await options.standard.listRevisions(standardActor(actor));
      return reply.send({
        data: rows
          .filter(
            (row) =>
              row.components.length > 0 &&
              row.components.every((component) =>
                ['mcp-server', 'agent-skill'].includes(component.kind)
              )
          )
          .map((row) => ({
            releaseHandle: standardReleaseHandle(row.packageId),
            packageKey: row.packageKey,
            name:
              typeof row.originalManifest['name'] === 'string'
                ? row.originalManifest['name']
                : row.packageKey,
            description:
              typeof row.originalManifest['description'] === 'string'
                ? row.originalManifest['description']
                : ''
          }))
      });
    });

    // ---------------------------------------------------------------- packages
    scope.get('/api/v1/plugin-market/packages', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard && !options.cordis)
        throw notConfigured(
          'plugin_runtime_not_configured',
          'Plugin runtime management is not configured.'
        );
      const query = allowedQuery(request, ['limit']);
      const limit = query['limit'] === undefined ? 50 : Number(query['limit']);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
        throw marketFail.invalid('Package list limit is invalid.');
      if (options.cordis) {
        const documents = await options.cordis(actor);
        const standardRows = options.standard
          ? await options.standard.listInstallations(standardActor(actor))
          : [];
        return reply.send({
          data: [
            ...documents
              .filter(
                (document, index, all) =>
                  document.product.sourceNamespace !== 'agent-plugins' &&
                  document.context.installation === 'installed' &&
                  (!document.native ||
                    all.findIndex(
                      (row) => row.native?.installationId === document.native?.installationId
                    ) === index)
              )
              .map((document) => cordisInstalledPackage(document, actor.tenantId)),
            ...(await Promise.all(
              standardRows
                .filter((row) => row.installation.observedState !== 'tombstoned')
                .map(describeStandard)
            ))
          ].slice(0, limit)
        });
      }
      const rows = await options.standard!.listInstallations(standardActor(actor));
      return reply.send({
        data: await Promise.all(
          rows
            .filter((row) => row.installation.observedState !== 'tombstoned')
            .slice(0, limit)
            .map(describeStandard)
        )
      });
    });

    scope.get('/api/v1/plugin-market/packages/detail', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard && !options.cordis)
        throw notConfigured(
          'plugin_runtime_not_configured',
          'Plugin runtime management is not configured.'
        );
      const query = allowedQuery(request, ['installationHandle']);
      const id = requireString(query['installationHandle'], 'Installation handle is required.');
      if (options.cordis) {
        const document = (await options.cordis(actor)).find(
          (document) =>
            (cordisIdentity(document) === id || document.native?.installationId === id) &&
            document.context.installation === 'installed'
        );
        if (document) return reply.send(cordisInstalledPackage(document, actor.tenantId));
      }
      if (!options.standard) throw marketFail.notFound();
      const row = await options.standard!.inspect(standardActor(actor), id);
      if (row.installation.observedState === 'tombstoned') throw marketFail.notFound();
      return reply.send(await describeStandard(row));
    });

    // ------------------------------------------------------------ installations
    scope.post('/api/v1/plugin-market/installations', async (request, _reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = readJsonObjectBody(request);
      if (
        typeof body['releaseHandle'] === 'string' &&
        body['releaseHandle'].startsWith('native:')
      ) {
        const { native } = await requireNative(request);
        const scope = body['scope'] as { kind?: unknown } | undefined;
        if (scope?.kind !== 'tenant')
          throw marketFail.invalid('Cordis installs require tenant scope.');
        return native.install(actor, body['releaseHandle'], idempotencyKey(request));
      }
      if (typeof body['planRef'] === 'string' && body['planRef'] !== '') {
        const key = idempotencyKey(request);
        const planDigest = requireString(body['planDigest'], 'Install request is invalid.');
        const planRef = requireString(body['planRef'], 'Install request is invalid.');
        const plan = await management.plan(actor.tenantId, planRef);
        if (!plan) throw marketFail.notFound();
        if (plan['plan_digest'] !== planDigest) {
          throw marketFail.conflict('The install plan digest does not match.');
        }
        const current = await management.release(actor, plan.source_namespace, plan.package_key);
        if (!current || current['release_digest'] !== plan['release_digest'])
          throw marketFail.conflict('The catalog release changed after preview.');
        if (!options.standard) throw marketFail.notConfigured();
        const revision = await boundStandardPackage(
          options.standard,
          actor,
          current['release_json'],
          String(plan['package_key'])
        );
        if (!revision) throw marketFail.notConfigured();
        const expectedPlanDigest = digestOf({
          releaseDigest: plan['release_digest'],
          entry: { sourceNamespace: plan['source_namespace'], packageKey: plan['package_key'] },
          standardPackage: { packageId: revision.packageId, digest: revision.digest }
        });
        const locks = plan['dependency_locks'];
        const lock = Array.isArray(locks)
          ? (locks[0] as Record<string, unknown> | undefined)
          : undefined;
        if (
          expectedPlanDigest !== planDigest ||
          lock?.['standardPackageId'] !== revision.packageId ||
          lock['standardPackageDigest'] !== revision.digest
        )
          throw marketFail.conflict('The install plan binding changed.');
        if (new Date(String(plan['expires_at'])).getTime() <= Date.now())
          throw marketFail.conflict('The install plan expired.');
        const requestedScope = body['scope'];
        if (
          !requestedScope ||
          typeof requestedScope !== 'object' ||
          Array.isArray(requestedScope) ||
          (requestedScope as Record<string, unknown>)['kind'] !== 'tenant'
        )
          throw marketFail.invalid('Only tenant-scoped standard installation is supported.');
        const installed = await options.standard.install(standardMarketActor(actor), {
          packageId: revision.packageId,
          idempotencyKey: `market-plan:${digestOf(key)}`
        });
        const snapshot = await options.standard.inspect(standardMarketActor(actor), installed.id);
        return standardOperation(snapshot);
      }
      if (!options.standard)
        throw notConfigured(
          'plugin_installation_not_configured',
          'Plugin installation is not configured.'
        );
      const releaseHandle = requireString(body['releaseHandle'], 'Install request is invalid.');
      const packageId = standardPackageId(releaseHandle);
      if (!packageId) throw marketFail.notConfigured();
      const scope = body['scope'];
      if (!scope || typeof scope !== 'object' || Array.isArray(scope))
        throw marketFail.invalid('Install scope is invalid.');
      const requestedScope = scope as Record<string, unknown>;
      if (requestedScope['kind'] !== 'tenant')
        throw marketFail.invalid('Only tenant-scoped standard installation is supported.');
      const key = idempotencyKey(request);
      const installed = await options.standard.install(standardActor(actor), {
        packageId,
        idempotencyKey: `market:${digestOf(key)}`
      });
      const snapshot = await options.standard.inspect(standardActor(actor), installed.id);
      return standardOperation(snapshot);
    });

    scope.get('/api/v1/plugin-market/installations/operations/detail', async (request, _reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const query = allowedQuery(request, ['operationHandle']);
      const handle = requireString(query['operationHandle'], 'Operation handle is required.');
      const standard = standardOperationHandle(handle);
      if (standard && options.standard) {
        const row = await options.standard.inspect(standardActor(actor), standard.id);
        if (row.installation.controlVersion !== standard.version) throw marketFail.notFound();
        return standardOperation(row);
      }
      if (handle.startsWith('op-')) {
        // Market-plane acceptance records are created by the install queue.
        throw marketFail.notFound();
      }
      throw notConfigured(
        'plugin_installation_operation_unavailable',
        'Plugin installation operations are not configured.'
      );
    });

    for (const action of ['retry', 'cancel'] as const) {
      scope.post(`/api/v1/plugin-market/installations/operations/${action}`, async () => {
        throw notConfigured(
          'plugin_installation_operation_unavailable',
          'Plugin installation operations are not configured.'
        );
      });
    }

    scope.get('/api/v1/plugin-market/installations/operations/events', async () => {
      throw notConfigured(
        'plugin_installation_operation_unavailable',
        'Plugin installation operations are not configured.'
      );
    });

    scope.post('/api/v1/plugin-market/installations/retirements', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard)
        throw notConfigured(
          'plugin_installation_retirement_unavailable',
          'Plugin installation retirement is not configured.'
        );
      idempotencyKey(request);
      const body = readJsonObjectBody(request);
      const id = requireString(body['installationHandle'], 'Installation handle is required.');
      const digest = requireString(body['expectedControlDigest'], 'Control digest is required.');
      const snapshot = await options.standard.inspect(standardActor(actor), id);
      if (standardControlDigest(snapshot) !== digest)
        throw marketFail.conflict('Installation control changed.');
      if (snapshot.installation.observedState === 'tombstoned') throw marketFail.notFound();
      const retired = await options.standard.revoke(
        standardActor(actor),
        id,
        snapshot.installation.controlVersion,
        'market_retirement'
      );
      return reply.send({
        installationHandle: id,
        operationHandle: `standard:${id}:${retired.controlVersion}`,
        retiredAt: retired.revokedAt,
        reused: false
      });
    });

    // -------------------------------------------------------------- activations
    scope.post('/api/v1/plugin-market/activations', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard)
        throw notConfigured(
          'plugin_activation_not_configured',
          'Plugin activation is not configured.'
        );
      const key = idempotencyKey(request);
      const body = readJsonObjectBody(request);
      const id = requireString(body['installationHandle'], 'Installation handle is required.');
      const leaseSeconds = body['requestedLeaseSeconds'];
      if (leaseSeconds !== undefined && leaseSeconds !== 0)
        throw notConfigured(
          'plugin_activation_not_configured',
          'Timed activation leases are not supported by the standard package owner.'
        );
      await options.standard.assertAction(standardActor(actor), 'enable', { installationId: id });
      const requestDigest = digestOf({ installationHandle: id, requestedLeaseSeconds: 0 });
      const replay = await existingStandardCommand(
        management,
        actor.tenantId,
        key,
        requestDigest,
        id
      );
      if (replay) return reply.send(replay);
      const before = await options.standard.inspect(standardActor(actor), id);
      if ((await describeStandard(before)).activation.status === 'unavailable')
        throw marketFail.conflict(
          'Installation resources are unavailable or unsettled; recovery is required.'
        );
      const racedReplay = await claimStandardCommand(
        management,
        actor.tenantId,
        key,
        requestDigest,
        id,
        before.installation.controlVersion
      );
      if (racedReplay) return reply.send(racedReplay);
      try {
        if (before.installation.observedState !== 'active') {
          try {
            await options.standard.enable(
              standardActor(actor),
              id,
              before.installation.controlVersion
            );
          } catch (error) {
            if (error instanceof StandardPluginError) throw error;
            throw new MarketError(
              503,
              'plugin_activation_operation_unavailable',
              'Plugin resource owner failed during activation; inspect and clean the installation.'
            );
          }
        }
        const settled = await options.standard.inspect(standardActor(actor), id);
        const response = standardOperation(settled, before.installation.observedState === 'active');
        const saved = await management.settle(actor.tenantId, key, requestDigest, response);
        if (!saved)
          throw new MarketError(
            503,
            'plugin_market_unavailable',
            'Activation settled but its command receipt could not be saved.'
          );
        return reply.send(response);
      } catch (error) {
        await management.fail(actor.tenantId, key).catch(() => {});
        throw error;
      }
    });

    scope.get('/api/v1/plugin-market/activations/operations/detail', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard)
        throw notConfigured(
          'plugin_activation_operation_unavailable',
          'Plugin activation operations are not configured.'
        );
      const query = allowedQuery(request, ['operationHandle']);
      const handle = requireString(query['operationHandle'], 'Operation handle is required.');
      const standard = standardOperationHandle(handle);
      if (!standard) throw marketFail.notFound();
      const row = await options.standard.inspect(standardActor(actor), standard.id);
      if (row.installation.controlVersion !== standard.version) throw marketFail.notFound();
      return reply.send(standardOperation(row));
    });

    scope.post('/api/v1/plugin-market/activations/revocations', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      if (!options.standard)
        throw notConfigured(
          'plugin_activation_operation_unavailable',
          'Plugin activation operations are not configured.'
        );
      const body = readJsonObjectBody(request);
      const id = requireString(body['leaseHandle'], 'Lease handle is required.');
      const digest = requireString(body['expectedRecordDigest'], 'Activation digest is required.');
      const reason = requireString(body['reason'], 'Revocation reason is required.');
      if (reason.length > 500) throw marketFail.invalid('Revocation reason is too long.');
      const snapshot = await options.standard.inspect(standardActor(actor), id);
      if (standardControlDigest(snapshot) !== digest)
        throw marketFail.conflict('Activation record changed.');
      if (
        snapshot.installation.observedState !== 'active' &&
        snapshot.control.phase !== 'activation_failed'
      )
        throw marketFail.conflict('Installation has no revocable activation.');
      const disabled = await options.standard.disable(
        standardActor(actor),
        id,
        snapshot.installation.controlVersion,
        reason
      );
      return reply.send({
        leaseHandle: id,
        operationHandle: `standard:${id}:${disabled.controlVersion}`,
        installationHandle: id,
        state: 'revoked',
        reused: false,
        controlVersion: disabled.controlVersion,
        recordDigest: standardControlDigest(
          await options.standard.inspect(standardActor(actor), id)
        ),
        issuedAt: snapshot.installation.activatedAt,
        revokedAt: disabled.updatedAt,
        revocationReason: reason
      });
    });

    // Both URLs share the same tenant-owned configuration adapter.
    const configurationGet = async (request: FastifyRequest) => {
      const { actor, native } = await requireNative(request);
      const query = allowedQuery(request, ['installationHandle', 'pluginKey', 'packageKey']);
      return native.configuration(
        actor,
        requireString(query['installationHandle'], 'Installation handle is required.')
      );
    };
    const configurationWrite =
      (action: 'save' | 'validate' | 'disable' | 'delete') => async (request: FastifyRequest) => {
        const { actor, native } = await requireNative(request);
        const query = allowedQuery(request, ['installationHandle', 'pluginKey', 'packageKey']);
        const id = requireString(query['installationHandle'], 'Installation handle is required.');
        const body = readJsonObjectBody(request);
        const key = idempotencyKey(request);
        return action === 'validate'
          ? native.validate(actor, id, body['values'])
          : native.change(
              actor,
              id,
              action === 'save' ? 'configure' : action === 'delete' ? 'reset' : 'disable',
              body['expectedControlVersion'],
              key,
              body['values']
            );
      };
    scope.get('/api/v1/plugin-market/configurations', configurationGet);
    scope.post('/api/v1/plugin-market/configurations', configurationWrite('save'));
    scope.post('/api/v1/plugin-market/configurations/validate', configurationWrite('validate'));
    scope.post('/api/v1/plugin-market/configurations/disable', configurationWrite('disable'));
    scope.post('/api/v1/plugin-market/configurations/delete', configurationWrite('delete'));
    scope.get('/api/self/v1/plugin/configurations', configurationGet);
    scope.post('/api/self/v1/plugin/configurations', configurationWrite('save'));
    scope.post('/api/self/v1/plugin/configurations/validate', configurationWrite('validate'));
    scope.post('/api/self/v1/plugin/configurations/disable', configurationWrite('disable'));
    scope.post('/api/self/v1/plugin/configurations/delete', configurationWrite('delete'));
    scope.get('/api/v1/plugin-market/native/versions', async (request) => {
      const { actor, native } = await requireNative(request);
      const query = allowedQuery(request, ['installationHandle']);
      return native.versions(
        actor,
        requireString(query['installationHandle'], 'Installation required.')
      );
    });
    scope.post('/api/v1/plugin-market/native/version', async (request) => {
      const { actor, native } = await requireNative(request);
      const body = readJsonObjectBody(request);
      return native.changeVersion(
        actor,
        requireString(body['installationHandle'], 'Installation required.'),
        body,
        idempotencyKey(request)
      );
    });

    scope.post('/api/v1/plugin-market/native/uninstall', async (request) => {
      const { actor, native } = await requireNative(request);
      idempotencyKey(request);
      const body = readJsonObjectBody(request);
      return {
        data: await native.uninstall(
          actor,
          requireString(body['installationHandle'], 'Installation handle is required.'),
          body['expectedControlVersion']
        )
      };
    });

    // ------------------------------------------------------------------- remote
    scope.get('/api/v1/plugin-market/remote-deployments', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
      // Protocol connection records are not Cordis installations. A real
      // Cordis adapter appears through the installation catalog instead.
      if (options.cordis) return reply.send({ items: [] });
      const rows = (
        await pool.query<QueryResultRow>(
          `SELECT operation_handle, binding_handle, release_digest, previous_release_digest,
                protocol, endpoint, observed_state, health, updated_at
         FROM plugin_market_remote_deployments
         WHERE tenant_id = $1 AND observed_state <> 'drained'`,
          [actor.tenantId]
        )
      ).rows;
      return reply.send({
        items: rows.map((row) => ({
          operationHandle: row['operation_handle'],
          bindingHandle: row['binding_handle'],
          releaseDigest: row['release_digest'],
          ...(row['previous_release_digest']
            ? { previousReleaseDigest: row['previous_release_digest'] }
            : {}),
          protocol: row['protocol'],
          endpointHost: hostOf(String(row['endpoint'])),
          observedState: row['observed_state'],
          health: row['health'],
          updatedAt: new Date(String(row['updated_at'])).toISOString()
        }))
      });
    });

    scope.post('/api/v1/plugin-market/remote-bindings', async (request, _reply) => {
      await requirePermission(request, 'agent.manage');
      const body = readJsonObjectBody(request);
      const operationHandle = requireString(body['operationHandle'], 'Remote binding is invalid.');
      if (typeof body['endpoint'] !== 'string')
        throw marketFail.invalid('Remote binding is invalid.');
      // No installation operations exist in this profile: the legacy
      // missing-operation branch.
      void operationHandle;
      throw marketFail.notFound();
    });

    if (pool)
      scope.post('/api/v1/plugin-market/remote-deployments/observe', async (request, reply) => {
        const actor = await requirePermission(request, 'agent.manage');
        const body = readJsonObjectBody(request);
        const operationHandle = requireString(
          body['operationHandle'],
          'Remote observation is invalid.'
        );
        const fence = body['fence'];
        const row = (
          await pool.query<QueryResultRow>(
            `SELECT binding_handle, release_digest, previous_release_digest, protocol, endpoint,
                observed_state, health, fence
         FROM plugin_market_remote_deployments WHERE tenant_id = $1 AND operation_handle = $2`,
            [actor.tenantId, operationHandle]
          )
        ).rows[0];
        if (!row) throw marketFail.notFound();
        if (typeof fence === 'number' && fence > 0 && Number(row['fence']) !== fence) {
          throw marketFail.conflict('The deployment fence changed.');
        }
        await pool.query(
          `UPDATE plugin_market_remote_deployments SET updated_at = now() WHERE tenant_id = $1 AND operation_handle = $2`,
          [actor.tenantId, operationHandle]
        );
        return reply.send(remoteBindingView(operationHandle, row, 'observed'));
      });

    scope.post('/api/v1/plugin-market/uninstalls', async (request, _reply) => {
      await requirePermission(request, 'agent.manage');
      const body = readJsonObjectBody(request);
      requireString(body['operationHandle'], 'Uninstall is invalid.');
      throw marketFail.notFound();
    });

    scope.post('/api/v1/plugin-market/change-previews', async (request, _reply) => {
      await requirePermission(request, 'agent.manage');
      readJsonObjectBody(request);
      throw marketFail.notFound();
    });

    scope.post('/api/v1/plugin-market/rollback-previews', async (request, _reply) => {
      await requirePermission(request, 'agent.manage');
      readJsonObjectBody(request);
      throw marketFail.notFound();
    });

    // ---------------------------------------------------------- bundle imports
    scope.post('/api/v1/plugin-market/bundle-imports', async (request, _reply) => {
      await requirePermission(request, 'tenant.manage');
      allowedQuery(request, ['tenantId', 'digest', 'admit']);
      const contentType = request.headers['content-type'] ?? '';
      if (contentType !== 'application/vnd.tlaic.plugin-bundle+zip') {
        throw new MarketError(400, 'plugin_bundle_invalid', 'The bundle content type is invalid.');
      }
      idempotencyKey(request);
      // The Ed25519 bundle verifier is not composed in this profile.
      throw marketFail.notConfigured();
    });
  });
}

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return '';
  }
}

function remoteBindingView(
  operationHandle: string,
  row: QueryResultRow,
  state: string
): Record<string, unknown> {
  return {
    operationHandle,
    bindingHandle: String(newId('bind')),
    releaseDigest: row['release_digest'],
    ...(row['previous_release_digest']
      ? { previousReleaseDigest: row['previous_release_digest'] }
      : {}),
    protocol: row['protocol'],
    observedState: row['observed_state'],
    health: row['health'],
    state,
    currentStep: 'observed'
  };
}
