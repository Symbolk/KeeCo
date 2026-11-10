import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  readingPositionOf,
  contentVisible,
  contentSourceInputSeq,
  encodeCursor,
  decodeCursor,
  type SessionStore
} from '@keeco/plugins/builtin/sessions';
import { z } from 'zod';
import {
  sessionMonitorQuery,
  listEnterpriseSessions,
  listSessionAuthorizations
} from './management-session-queries.js';
import { managementRequestContext } from './management-credentials.js';

export function registerManagementSessionMonitor(
  app: FastifyInstance,
  options: {
    pool: Pool;
    workspaceId: string;
    store: SessionStore;
    permits: (user: { id: string; tenantId: string }, permission: string) => Promise<boolean>;
  }
) {
  const base = '/api/v1/observability/sessions';
  const principal = async () => {
    const scope = managementRequestContext.getStore()?.scope;
    if (!scope?.tenantId) return null;
    return (await options.permits({ id: scope.userId, tenantId: scope.tenantId }, 'agent.manage'))
      ? scope
      : null;
  };
  app.get(base, async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const actor = await principal();
    if (!actor) return reply.code(403).send({ error: { message: '需要企业智能体管理权限。' } });
    const parsed = sessionMonitorQuery.safeParse(request.query);
    if (!parsed.success)
      return reply.code(400).send({ error: { message: '查询条件无效，请检查时间范围和分页。' } });
    const page = await listEnterpriseSessions(
      options.pool,
      actor.tenantId,
      options.workspaceId,
      parsed.data
    );
    if (!(await principal()))
      return reply.code(403).send({ error: { message: '企业管理权限已变化。' } });
    return page;
  });
  app.get(base + '/:sessionId/authorizations', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const actor = await principal();
    if (!actor) return reply.code(403).send({ error: { message: '需要企业智能体管理权限。' } });
    const { sessionId } = request.params as { sessionId: string };
    const parsed = z
      .object({ page: z.coerce.number().int().min(1).max(100000).default(1) })
      .safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: { message: '分页无效。' } });
    const scope = { tenantId: actor.tenantId };
    const session = await options.store.getSession(scope, sessionId);
    if (
      !session ||
      session.workspaceId !== options.workspaceId ||
      session.lifecycle === 'tombstoned'
    )
      return reply.code(404).send({ error: { message: '会话不存在。' } });
    const page = await listSessionAuthorizations(
      options.pool,
      actor.tenantId,
      sessionId,
      parsed.data.page
    );
    const after = await options.store.getSession(scope, sessionId);
    if (
      !(await principal()) ||
      !after ||
      after.lifecycle === 'tombstoned' ||
      after.workspaceId !== options.workspaceId
    )
      return reply.code(403).send({ error: { message: '企业管理权限已变化。' } });
    return page;
  });
  app.get(base + '/:sessionId/events', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const actor = await principal();
    if (!actor) return reply.code(403).send({ error: { message: '需要企业智能体管理权限。' } });
    const { sessionId } = request.params as { sessionId: string };
    const { cursor } = request.query as { cursor?: string };
    const scope = { tenantId: actor.tenantId };
    const access = async () => {
      const session = await options.store.getSession(scope, sessionId);
      if (
        !session ||
        session.workspaceId !== options.workspaceId ||
        session.lifecycle === 'tombstoned'
      )
        return null;
      const memberships = await options.store.listMemberships(scope, sessionId);
      const position = readingPositionOf(session, memberships, 'human', actor.userId);
      return { position, session };
    };
    const before = await access();
    if (!before) return reply.code(404).send({ error: { message: '会话不存在或不可见。' } });
    const binding = {
      v: 1 as const,
      tenantId: actor.tenantId,
      principalType: 'human',
      principalId: actor.userId,
      resourceKind: 'enterprise-session-monitor',
      resourceId: sessionId,
      authorization: JSON.stringify([before.session.policyRevision, before.position]),
      projection: '1'
    };
    let afterSeq = -1;
    if (cursor) {
      let decoded;
      try {
        decoded = decodeCursor(cursor);
      } catch {
        return reply.code(400).send({ error: { message: '执行记录游标无效，请重新读取。' } });
      }
      if (
        decoded.tenantId !== binding.tenantId ||
        decoded.principalId !== binding.principalId ||
        decoded.resourceId !== sessionId ||
        decoded.resourceKind !== binding.resourceKind
      )
        return reply.code(400).send({ error: { message: '执行记录游标与当前会话不匹配。' } });
      if (decoded.authorization !== binding.authorization)
        return { title: before.session.title, cursor: '', reset: true, events: [] };
      afterSeq = Number(decoded.position);
      if (!Number.isSafeInteger(afterSeq) || afterSeq < -1)
        return reply.code(400).send({ error: { message: '执行记录游标无效。' } });
    }
    // Management permission releases execution metadata across this enterprise.
    // Private input/question text still requires the original audience/history grant.
    const page = await options.store.listEvents(scope, sessionId, { afterSeq, limit: 100 });
    const facts = page.events.length
      ? await options.pool.query<{ seq: string; at: Date; requests: string[] }>(
          `SELECT e.seq::text, e.occurred_at AS at, ARRAY(
          SELECT t.request_id FROM agent_runs r
          JOIN agent_call_correlations c ON c.run_id=r.id AND c.kind='model'
          CROSS JOIN LATERAL (
            SELECT request_id FROM request_traces WHERE tenant_id=r.tenant_id
            UNION ALL SELECT request_id FROM trace_archive_ledger WHERE tenant_id=r.tenant_id
          ) t
          WHERE e.type='call.updated' AND e.payload->>'kind'='model'
            AND r.session_id=e.session_id AND r.tenant_id=$1 AND r.id=e.source_id AND c.call_id=e.payload->>'callId'
            AND (t.request_id='attempt:'||c.attempt_id OR
              (starts_with(t.request_id,'attempt:'||c.attempt_id||':recovery:') AND split_part(t.request_id,':',4) ~ '^[1-9][0-9]*$'))
          ORDER BY t.request_id
        ) AS requests FROM session_events e WHERE e.session_id=$2 AND e.seq=ANY($3::bigint[])`,
          [scope.tenantId, sessionId, page.events.map((event) => event.seq)]
        )
      : undefined;
    const bySeq = new Map(facts?.rows.map((row) => [row.seq, row]));
    const summary = (
      await listEnterpriseSessions(
        options.pool,
        actor.tenantId,
        options.workspaceId,
        sessionMonitorQuery.parse({ q: sessionId })
      )
    ).sessions.find((s) => s.id === sessionId);
    const after = await access();
    if (!after || !(await principal()))
      return reply.code(403).send({ error: { message: '会话读取权限已变化。' } });
    const reset =
      after.session.policyRevision !== before.session.policyRevision ||
      JSON.stringify(before.position) !== JSON.stringify(after.position);
    return {
      title: after.session.title,
      cursor: encodeCursor({
        ...binding,
        watermark: String(page.lastSeq),
        position: String(page.events.at(-1)?.seq ?? afterSeq)
      }),
      session: summary,
      contentAccess: Boolean(after.position),
      reset,
      events: reset
        ? []
        : page.events.map((event) => {
            const payload = (event.payload ?? {}) as Record<string, unknown>;
            const approval = payload['approval'] as Record<string, unknown> | null;
            const field = (value: unknown) => (typeof value === 'string' ? value : undefined);
            const note =
              field(approval?.['reason']) ??
              (after.position &&
              contentVisible(
                after.position,
                event.audience ?? 'members',
                contentSourceInputSeq(payload)
              )
                ? event.type === 'question.asked'
                  ? field(payload['question'])
                  : event.type === 'input.accepted'
                    ? field(payload['excerpt'])
                    : undefined
                : undefined);
            return {
              note: note && note.length > 600 ? note.slice(0, 600) + '…' : note,
              seq: String(event.seq),
              type: event.type,
              at: bySeq.get(String(event.seq))?.at,
              runId:
                field(payload['runId']) ??
                field(payload['targetRunId']) ??
                field(payload['askedByRun']) ??
                field((event.cause as Record<string, unknown> | undefined)?.['runId']) ??
                (event.source.kind === 'run' ? event.source.id : undefined),
              kind: field(payload['kind']),
              status: field(payload['status']),
              disposition: field(payload['disposition']),
              name: field(payload['modelName']) ?? field(payload['tool']),
              approval: field(approval?.['status']),
              callId: field(payload['callId']),
              actorId: event.actor.id,
              requests: bySeq.get(String(event.seq))?.requests ?? []
            };
          })
    };
  });
}
