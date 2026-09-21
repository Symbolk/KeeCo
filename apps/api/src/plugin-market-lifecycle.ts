import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import {
  allowedQuery,
  marketProblem,
  type MarketErrorCode,
  idempotencyKey,
  MarketError,
  marketFail,
  newId,
  readJsonObjectBody,
  requireString
} from './plugin-market-shared.js';

/**
 * The plugin lifecycle surface (packages / installations / activations /
 * configurations / remote), ported from the legacy pluginruntime transport
 * plus the market-plane dual-mode branches. The runtime EXECUTION plane
 * (installation queue, activation engine, plugin configuration
 * definitions) is not composed in this profile, so those operations answer
 * the legacy nil-dependency codes exactly — 503 plugin_*_not_configured —
 * never a fabricated success. What IS locally real: the installable list
 * over admitted releases, the plan-consuming install branch (validates the
 * stored immutable plan, then refuses on the absent queue), and the remote
 * deployment bookkeeping (list / observe with the stale-fence conflict).
 */

export interface MarketLifecycleOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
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
      if (error instanceof MarketError) return marketProblem(reply, request, error);
      throw error;
    });
    const { pool, authorize, resolveActor } = options;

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
      if (!(await authorize(actor, permission))) throw marketFail.denied();
      return actor;
    };

    const notConfigured = (code: MarketErrorCode, message: string): MarketError =>
      new MarketError(503, code, message);

    // ------------------------------------------------------------- installable
    scope.get('/api/v1/plugin-market/installable', async (request, reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const rows = (
        await pool.query<QueryResultRow>(
          `SELECT DISTINCT package_key, release_json FROM plugin_market_releases
         WHERE tenant_id = $1 ORDER BY package_key`,
          [actor.tenantId]
        )
      ).rows;
      return reply.send({
        data: rows.map((row) => {
          const release = row['release_json'] as Record<string, unknown>;
          const product = (release['product'] as Record<string, unknown>) ?? {};
          return {
            releaseHandle: String(row['package_key']),
            packageKey: String(row['package_key']),
            name:
              typeof product['name'] === 'string' ? product['name'] : String(row['package_key']),
            description: typeof product['summary'] === 'string' ? product['summary'] : ''
          };
        })
      });
    });

    // ---------------------------------------------------------------- packages
    scope.get('/api/v1/plugin-market/packages', async () => {
      throw notConfigured(
        'plugin_runtime_not_configured',
        'Plugin runtime management is not configured.'
      );
    });

    scope.get('/api/v1/plugin-market/packages/detail', async () => {
      throw notConfigured(
        'plugin_runtime_not_configured',
        'Plugin runtime management is not configured.'
      );
    });

    // ------------------------------------------------------------ installations
    scope.post('/api/v1/plugin-market/installations', async (request, _reply) => {
      const actor = await requirePermission(request, 'agent.manage');
      const body = readJsonObjectBody(request);
      if (typeof body['planRef'] === 'string' && body['planRef'] !== '') {
        idempotencyKey(request);
        const planDigest = requireString(body['planDigest'], 'Install request is invalid.');
        const planRef = requireString(body['planRef'], 'Install request is invalid.');
        const plan = (
          await pool.query<QueryResultRow>(
            `SELECT plan_digest, release_digest FROM plugin_market_install_plans
           WHERE tenant_id = $1 AND plan_ref = $2`,
            [actor.tenantId, planRef]
          )
        ).rows[0];
        if (!plan) throw marketFail.notFound();
        if (plan['plan_digest'] !== planDigest) {
          throw marketFail.conflict('The install plan digest does not match.');
        }
        // The installation queue is not composed in this profile: the legacy
        // nil-port branch (never a fabricated acceptance).
        throw marketFail.notConfigured();
      }
      throw notConfigured(
        'plugin_installation_not_configured',
        'Plugin installation is not configured.'
      );
    });

    scope.get('/api/v1/plugin-market/installations/operations/detail', async (request, _reply) => {
      await requirePermission(request, 'agent.manage');
      const query = allowedQuery(request, ['operationHandle']);
      const handle = requireString(query['operationHandle'], 'Operation handle is required.');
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

    scope.post('/api/v1/plugin-market/installations/retirements', async () => {
      throw notConfigured(
        'plugin_installation_retirement_unavailable',
        'Plugin installation retirement is not configured.'
      );
    });

    // -------------------------------------------------------------- activations
    scope.post('/api/v1/plugin-market/activations', async () => {
      throw notConfigured(
        'plugin_activation_not_configured',
        'Plugin activation is not configured.'
      );
    });

    scope.get('/api/v1/plugin-market/activations/operations/detail', async () => {
      throw notConfigured(
        'plugin_activation_operation_unavailable',
        'Plugin activation operations are not configured.'
      );
    });

    scope.post('/api/v1/plugin-market/activations/revocations', async () => {
      throw notConfigured(
        'plugin_activation_operation_unavailable',
        'Plugin activation operations are not configured.'
      );
    });

    // ----------------------------------------------------------- configurations
    const configurationUnavailable = (): MarketError =>
      notConfigured('plugin_configuration_unavailable', 'Plugin configuration is not configured.');
    // Literal paths for the coverage ledger's static discovery.
    scope.get('/api/v1/plugin-market/configurations', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/v1/plugin-market/configurations', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/v1/plugin-market/configurations/validate', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/v1/plugin-market/configurations/disable', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/v1/plugin-market/configurations/delete', async () => {
      throw configurationUnavailable();
    });
    scope.get('/api/self/v1/plugin/configurations', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/self/v1/plugin/configurations', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/self/v1/plugin/configurations/validate', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/self/v1/plugin/configurations/disable', async () => {
      throw configurationUnavailable();
    });
    scope.post('/api/self/v1/plugin/configurations/delete', async () => {
      throw configurationUnavailable();
    });

    // ------------------------------------------------------------------- remote
    scope.get('/api/v1/plugin-market/remote-deployments', async (request, reply) => {
      const actor = await requirePermission(request, 'workspace.access');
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
