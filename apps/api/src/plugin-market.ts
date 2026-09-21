import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { z } from 'zod';

/**
 * Plugin Market slice 1 — the source policy surface (P21 plugin-market),
 * ported from the legacy Go pluginmarket module (service/community.go,
 * repository/postgres/source_policy.go, transport/http/handler.go):
 *
 * - GET  /api/v1/plugin-market/sources        — per-tenant policies of every
 *   REGISTERED source (tenant.manage gated); a source with no stored row
 *   answers its default: enabled only for the "community" source, revision 0.
 * - POST /api/v1/plugin-market/sources/policy — CAS update
 *   {sourceId, enabled, expectedRevision}: revision 0 inserts (conflict if a
 *   row exists), revision n>0 updates only from exactly n. Error codes match
 *   the legacy problem envelope: plugin_market_invalid_request (400),
 *   plugin_source_policy_conflict (409), plugin_market_unavailable (503).
 *
 * The source registry is composed here (legacy: in-process source adapters;
 * v1 registers the default "community" source — its search/intake adapters
 * are the later market slices). This app-edge module holds the vertical
 * until the full market domain package lands, mirroring the
 * protocol-authentication.ts precedent; later slices move the store into the
 * domain package unchanged.
 */

export interface MarketSourcePolicy {
  readonly tenantId: string;
  readonly sourceId: string;
  readonly enabled: boolean;
  readonly revision: number;
  readonly updatedBy: string | null;
  readonly updatedAt: Date | null;
}

/** The composed source registry (legacy CommunitySearch.sources). */
export class MarketSourceRegistry {
  private readonly ids: readonly string[];
  constructor(ids: readonly string[] = ['community']) {
    const cleaned = ids.map((id) => id.trim()).filter((id) => id !== '');
    this.ids = [...new Set(cleaned)].sort();
  }
  list(): readonly string[] {
    return this.ids;
  }
  supports(sourceId: string): boolean {
    return this.ids.includes(sourceId);
  }
}

export class PluginMarketError extends Error {
  constructor(
    readonly kind: 'invalid' | 'conflict' | 'unavailable',
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'PluginMarketError';
  }
}

const invalid = (message: string): PluginMarketError =>
  new PluginMarketError('invalid', 'plugin_market_invalid_request', message);
const conflict = (): PluginMarketError =>
  new PluginMarketError(
    'conflict',
    'plugin_source_policy_conflict',
    'The source policy revision changed.'
  );
const unavailable = (): PluginMarketError =>
  new PluginMarketError(
    'unavailable',
    'plugin_market_unavailable',
    'The Plugin Market store is unavailable.'
  );

/** Port of the legacy postgres source-policy repository (same SQL shape). */
export class PgSourcePolicyStore {
  constructor(private readonly pool: Pool) {}

  async getSourcePolicy(tenantId: string, sourceId: string): Promise<MarketSourcePolicy | null> {
    const result = await this.pool.query<QueryResultRow>(
      `SELECT tenant_id, source_id, enabled, revision, updated_by, updated_at
       FROM plugin_source_policies WHERE tenant_id = $1 AND source_id = $2`,
      [tenantId, sourceId]
    );
    const row = result.rows[0];
    return row ? sourcePolicyRow(row) : null;
  }

  async putSourcePolicy(
    tenantId: string,
    sourceId: string,
    enabled: boolean,
    actorId: string,
    expectedRevision: number
  ): Promise<MarketSourcePolicy> {
    if (tenantId === '' || sourceId === '' || actorId === '' || expectedRevision < 0) {
      throw conflict();
    }
    const result =
      expectedRevision === 0
        ? await this.pool.query<QueryResultRow>(
            `INSERT INTO plugin_source_policies (tenant_id, source_id, enabled, revision, updated_by)
             VALUES ($1, $2, $3, 1, $4)
             ON CONFLICT (tenant_id, source_id) DO NOTHING
             RETURNING tenant_id, source_id, enabled, revision, updated_by, updated_at`,
            [tenantId, sourceId, enabled, actorId]
          )
        : await this.pool.query<QueryResultRow>(
            `UPDATE plugin_source_policies
             SET enabled = $3, revision = revision + 1, updated_by = $4, updated_at = now()
             WHERE tenant_id = $1 AND source_id = $2 AND revision = $5
             RETURNING tenant_id, source_id, enabled, revision, updated_by, updated_at`,
            [tenantId, sourceId, enabled, actorId, expectedRevision]
          );
    const row = result.rows[0];
    if (!row) throw conflict();
    return sourcePolicyRow(row);
  }
}

function sourcePolicyRow(row: QueryResultRow): MarketSourcePolicy {
  return {
    tenantId: String(row['tenant_id']),
    sourceId: String(row['source_id']),
    enabled: row['enabled'] === true,
    revision: Number(row['revision']),
    updatedBy: row['updated_by'] === null ? null : String(row['updated_by']),
    updatedAt: row['updated_at'] === null ? null : new Date(String(row['updated_at']))
  };
}

/** Port of the legacy CommunitySearch source-policy service. */
export class SourcePolicyService {
  constructor(
    private readonly registry: MarketSourceRegistry,
    private readonly store: PgSourcePolicyStore
  ) {}

  /** Default when no row exists: enabled only for the community source. */
  private async defaultPolicy(tenantId: string, sourceId: string): Promise<MarketSourcePolicy> {
    return {
      tenantId,
      sourceId,
      enabled: sourceId === 'community',
      revision: 0,
      updatedBy: null,
      updatedAt: null
    };
  }

  private async policyOf(tenantId: string, sourceId: string): Promise<MarketSourcePolicy> {
    if (!this.registry.supports(sourceId) || tenantId === '')
      throw invalid('Unknown market source.');
    const stored = await this.store.getSourcePolicy(tenantId, sourceId);
    if (stored) {
      if (stored.tenantId !== tenantId || stored.sourceId !== sourceId || stored.revision < 1) {
        throw unavailable();
      }
      return stored;
    }
    return this.defaultPolicy(tenantId, sourceId);
  }

  async sourcePolicies(tenantId: string): Promise<MarketSourcePolicy[]> {
    const policies: MarketSourcePolicy[] = [];
    for (const sourceId of this.registry.list()) {
      policies.push(await this.policyOf(tenantId, sourceId));
    }
    return policies;
  }

  async putSourcePolicy(
    tenantId: string,
    sourceId: string,
    enabled: boolean,
    actorId: string,
    expectedRevision: number
  ): Promise<MarketSourcePolicy> {
    if (
      !this.registry.supports(sourceId) ||
      tenantId === '' ||
      actorId === '' ||
      expectedRevision < 0
    ) {
      throw invalid('Unknown market source.');
    }
    const policy = await this.store.putSourcePolicy(
      tenantId,
      sourceId,
      enabled,
      actorId,
      expectedRevision
    );
    if (
      policy.tenantId !== tenantId ||
      policy.sourceId !== sourceId ||
      policy.enabled !== enabled ||
      policy.revision !== expectedRevision + 1
    ) {
      throw unavailable();
    }
    return policy;
  }
}

export interface PluginMarketRoutesOptions {
  service: SourcePolicyService;
  /** Legacy PermissionTenantManage ("tenant.manage"), fail-closed. */
  authorize: (actor: { tenantId: string; userId: string }) => Promise<boolean>;
  resolveActor?: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

const STATUS: Record<PluginMarketError['kind'], number> = {
  invalid: 400,
  conflict: 409,
  unavailable: 503
};

function problem(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: string,
  message: string
): FastifyReply {
  const detail = `${message} [${code}]`;
  return reply.code(status).send({
    type: 'about:blank',
    title: message,
    status,
    code,
    detail,
    error: detail,
    requestId: request.id
  });
}

function policyView(policy: MarketSourcePolicy): Record<string, unknown> {
  return {
    sourceId: policy.sourceId,
    enabled: policy.enabled,
    revision: policy.revision,
    ...(policy.updatedBy !== null ? { updatedBy: policy.updatedBy } : {}),
    ...(policy.updatedAt !== null ? { updatedAt: policy.updatedAt.toISOString() } : {})
  };
}

const putPolicySchema = z.strictObject({
  sourceId: z.string().min(1),
  enabled: z.boolean(),
  expectedRevision: z.number().int().min(0)
});

export function registerPluginMarketRoutes(
  app: FastifyInstance,
  options: PluginMarketRoutesOptions
): void {
  const requireManage = async (
    request: FastifyRequest,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = options.resolveActor?.(request) ?? null;
    if (!actor) {
      problem(reply, request, 401, 'authentication_required', 'Authentication is required.');
      return null;
    }
    if (!(await options.authorize(actor))) {
      problem(
        reply,
        request,
        403,
        'tenant_manage_required',
        'Tenant management permission is required.'
      );
      return null;
    }
    return actor;
  };

  app.get('/api/v1/plugin-market/sources', async (request, reply) => {
    const actor = await requireManage(request, reply);
    if (!actor) return reply;
    try {
      const policies = await options.service.sourcePolicies(actor.tenantId);
      return reply.send({ items: policies.map(policyView) });
    } catch (error) {
      if (error instanceof PluginMarketError)
        return problem(reply, request, STATUS[error.kind], error.code, error.message);
      return problem(
        reply,
        request,
        503,
        'plugin_market_unavailable',
        'The Plugin Market store is unavailable.'
      );
    }
  });

  app.post('/api/v1/plugin-market/sources/policy', async (request, reply) => {
    const actor = await requireManage(request, reply);
    if (!actor) return reply;
    const parsed = putPolicySchema.safeParse(request.body);
    if (!parsed.success) {
      return problem(
        reply,
        request,
        400,
        'plugin_market_invalid_request',
        'The Plugin Market request is invalid.'
      );
    }
    try {
      const policy = await options.service.putSourcePolicy(
        actor.tenantId,
        parsed.data.sourceId,
        parsed.data.enabled,
        `user:${actor.userId}`,
        parsed.data.expectedRevision
      );
      return reply.send(policyView(policy));
    } catch (error) {
      if (error instanceof PluginMarketError)
        return problem(reply, request, STATUS[error.kind], error.code, error.message);
      return problem(
        reply,
        request,
        503,
        'plugin_market_unavailable',
        'The Plugin Market store is unavailable.'
      );
    }
  });
}
