import { z } from 'zod';
import type { LocalNativeRunningAgents } from './native-running-agents.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { SqliteDatabase } from '@keeco/storage';
import {
  externalAgentNames,
  externalAgentProviderSchema,
  type ExternalAgentProvider,
  type RunningAgentGroup,
  type RunningAgentsSnapshot
} from '@keeco/contracts';

type Actor = { tenantId: string; userId: string; accountId?: string; ownerId?: string };
type Row = {
  run_id: string;
  session_id: string;
  title: string;
  call_id: string | null;
  capability_id: string | null;
};
type Query = (sql: string, values: string[]) => Promise<Row[]>;

/** Reads the existing execution ledger and active memberships, never the session's import origin. */
export class RunningAgents {
  constructor(
    private readonly query: Query,
    private readonly dialect: 'sqlite' | 'postgres',
    private readonly externalRunning?: (
      actor: Actor,
      provider: ExternalAgentProvider,
      runId: string,
      callId: string
    ) => Promise<boolean>
  ) {}
  static postgres(pool: Pool) {
    return new RunningAgents(async (sql, values) => {
      let index = 0;
      return (
        await pool.query<Row>(
          sql.replace(/\?/g, () => `$${++index}`),
          values
        )
      ).rows;
    }, 'postgres');
  }
  static sqlite(db: SqliteDatabase, externalRunning?: RunningAgents['externalRunning']) {
    return new RunningAgents(
      async (sql, values) => (await db.query(sql, values)).rows as unknown as Row[],
      'sqlite',
      externalRunning
    );
  }
  async read(
    workspaceId: string,
    actor: Actor,
    subjects: readonly Actor[] = [actor]
  ): Promise<RunningAgentGroup[]> {
    if (!subjects.length) return [];
    const debug =
      this.dialect === 'sqlite'
        ? "json_extract(i.authority_ceiling,'$.executionBinding.agentDebug.agentId')"
        : "i.authority_ceiling->'executionBinding'->'agentDebug'->>'agentId'";
    const rows = await this.query(
      `SELECT r.id AS run_id, s.id AS session_id, s.title,
      c.id AS call_id, c.capability_id FROM agent_runs r
      JOIN sessions s ON s.id=r.session_id AND s.tenant_id=r.tenant_id AND s.workspace_id=r.workspace_id
      LEFT JOIN agent_calls c ON c.run_id=r.id AND c.kind='tool' AND c.status='dispatched'
        AND c.generation=r.lease_generation AND c.capability_id LIKE 'external.%.run'
      WHERE r.workspace_id=? AND r.status='running' AND s.lifecycle='open'
        AND EXISTS (SELECT 1 FROM session_memberships m WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id
          AND m.principal_type='human' AND m.status='active' AND (${subjects.map(() => '(m.tenant_id=? AND m.principal_id=?)').join(' OR ')}))
        AND NOT EXISTS (SELECT 1 FROM session_inputs i WHERE i.session_id=s.id AND i.tenant_id=s.tenant_id
          AND i.input_seq=1 AND ${debug} IS NOT NULL)
      ORDER BY s.updated_at DESC, s.id, r.id, c.id`,
      [workspaceId, ...subjects.flatMap((s) => [s.tenantId, s.userId])]
    );
    const groups = new Map<RunningAgentGroup['key'], RunningAgentGroup>();
    const seen = new Set<string>();
    for (const row of rows) {
      let key: RunningAgentGroup['key'] = 'keeco';
      if (row.call_id) {
        const parsed = externalAgentProviderSchema.safeParse(row.capability_id?.slice(9, -4));
        // Dispatch alone does not prove the external peer is still running after recovery.
        if (
          !parsed.success ||
          !(await this.externalRunning?.(actor, parsed.data, row.run_id, row.call_id))
        )
          continue;
        key = parsed.data;
      }
      const task = `${key}:${row.call_id ?? row.run_id}`;
      if (seen.has(task)) continue;
      seen.add(task);
      let group = groups.get(key);
      if (!group) {
        group = {
          key,
          name: key === 'keeco' ? 'KeeCo' : externalAgentNames[key],
          taskCount: 0,
          sessions: [],
          scope: 'keeco'
        };
        groups.set(key, group);
      }
      group.taskCount++;
      const session = group.sessions.find((s) => s.sessionId === row.session_id);
      if (session) session.taskCount++;
      else group.sessions.push({ sessionId: row.session_id, title: row.title, taskCount: 1 });
    }
    return [...groups.values()].sort(
      (a, b) => b.taskCount - a.taskCount || a.name.localeCompare(b.name)
    );
  }
}

export function registerRunningAgentRoutes(
  app: FastifyInstance,
  options: {
    service: RunningAgents;
    workspaceId: string;
    actor: (request: FastifyRequest) => Actor | null;
    original?: Pick<LocalNativeRunningAgents, 'read' | 'open'>;
    installed?: () => Promise<ExternalAgentProvider[]>;
  }
) {
  if (options.original)
    app.post('/api/v1/running-agents/open', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const actor = options.actor(request);
      if (!actor?.ownerId)
        return reply.code(401).send({ error: { code: 'authentication_required' } });
      if (request.headers.origin !== `${request.protocol}://${request.host}`)
        return reply.code(403).send({ error: { code: 'origin_required' } });
      const parsed = z
        .strictObject({
          provider: externalAgentProviderSchema,
          nativeRef: z.string().min(1).max(256)
        })
        .safeParse(request.body);
      if (!parsed.success)
        return reply.code(400).send({ error: { code: 'invalid_native_session' } });
      try {
        const sessionId = await options.original!.open(
          actor,
          parsed.data.provider,
          parsed.data.nativeRef
        );
        if (!sessionId)
          return reply.code(409).send({ error: { code: 'native_observation_expired' } });
        return { sessionId };
      } catch {
        return reply.code(409).send({ error: { code: 'native_session_open_failed' } });
      }
    });
  app.get('/api/v1/running-agents', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = options.actor(request);
    if (!actor) return reply.code(401).send({ error: { code: 'authentication_required' } });
    const query = z
      .object({ includeNative: z.enum(['0', '1']).optional() })
      .safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: { code: 'invalid_query' } });
    const agents = await options.service.read(
      options.workspaceId,
      actor,
      request.resourceActors ?? [actor]
    );
    // Compact managed-session indicators do not consume native-only observations.
    // Do not delay their ledger snapshot behind external application scanning.
    const originalApps =
      query.data.includeNative === '0'
        ? []
        : options.original
          ? await options.original.read(actor, agents)
          : ((await options.installed?.()) ?? []).map((provider) => ({
              provider,
              state: 'unsupported' as const
            }));
    return {
      observedAt: new Date().toISOString(),
      agents,
      originalApps
    } satisfies RunningAgentsSnapshot;
  });
}
