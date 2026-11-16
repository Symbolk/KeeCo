import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import {
  readingPositionOf,
  contentVisible,
  contentSourceInputSeq,
  encodeCursor,
  decodeCursor,
  type SessionProjectionStore,
  type SessionTenantScope,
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
    store: SessionStore & SessionProjectionStore;
    hydrateItems?: (
      scope: SessionTenantScope,
      items: import('@keeco/contracts').SessionItemView[]
    ) => Promise<import('@keeco/contracts').SessionItemView[]>;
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
  app.get(base + '/run-history', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const actor = await principal();
    if (!actor) return reply.code(403).send({ error: { message: '需要企业智能体管理权限。' } });
    const parsed = z
      .object({
        before: z.string().datetime({ offset: true }).optional(),
        beforeId: z.string().min(1).max(200).optional(),
        runId: z.string().min(1).max(200).optional()
      })
      .refine((q) => Boolean(q.before) === Boolean(q.beforeId))
      .safeParse(request.query);
    if (!parsed.success) return reply.code(400).send({ error: { message: '分页条件无效。' } });
    const { rows } = await options.pool.query<{ id: string; createdAt: string }>(
      `SELECT r.id, r.session_id AS "sessionId", s.title, r.status,
        to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",r.updated_at AS "updatedAt",
        r.binding#>>'{agent,revisionId}' AS "runtimeRevisionId",
        r.failure->>'code' AS "failureCode",
        (r.status='running' AND EXISTS(SELECT 1 FROM session_questions q WHERE q.tenant_id=r.tenant_id AND q.session_id=s.id AND q.asked_by_run=r.id AND q.status='asked')) AS "awaitsAnswer",
        (r.status='running' AND EXISTS(SELECT 1 FROM agent_run_tool_approvals a WHERE a.run_id=r.id AND a.status='pending' AND a.expires_at>now())) AS "awaitsApproval",
        owner.name AS "ownerName", owner.email AS "ownerEmail",
        (SELECT count(*)::int FROM agent_runs earlier WHERE earlier.tenant_id=r.tenant_id
          AND earlier.workspace_id=r.workspace_id AND earlier.session_id=r.session_id
          AND (earlier.created_at, earlier.id) <= (r.created_at, r.id)) AS "sessionRound"
       FROM agent_runs r JOIN sessions s ON s.id=r.session_id AND s.tenant_id=r.tenant_id AND s.workspace_id=r.workspace_id
       LEFT JOIN LATERAL (
         SELECT u.display_name AS name, u.email FROM identity_users u
         LEFT JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id
         WHERE s.owner_type='human' AND u.tenant_id=s.tenant_id
           AND (u.id=s.owner_id OR m.account_id=s.owner_id)
         ORDER BY (u.id=s.owner_id) DESC, u.id LIMIT 1
       ) owner ON true
       WHERE r.tenant_id=$1 AND r.workspace_id=$2 AND s.lifecycle<>'tombstoned'
         AND ($3::timestamptz IS NULL OR (r.created_at,r.id)<($3,$4))
         AND ($5::text IS NULL OR r.id=$5)
       ORDER BY r.created_at DESC,r.id DESC LIMIT 101`,
      [
        actor.tenantId,
        options.workspaceId,
        parsed.data.before ?? null,
        parsed.data.beforeId ?? null,
        parsed.data.runId ?? null
      ]
    );
    if (!(await principal()))
      return reply.code(403).send({ error: { message: '企业管理权限已变化。' } });
    const last = rows[99];
    return {
      items: rows.slice(0, 100),
      next: rows.length > 100 && last ? { before: last.createdAt, beforeId: last.id } : null
    };
  });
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
      .object({
        page: z.coerce.number().int().min(1).max(100000).default(1),
        runId: z.string().min(1).max(200).optional(),
        callId: z.string().min(1).max(512).optional()
      })
      .refine((q) => Boolean(q.runId) === Boolean(q.callId))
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
      parsed.data.page,
      parsed.data.runId && parsed.data.callId
        ? { runId: parsed.data.runId, callId: parsed.data.callId }
        : undefined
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
      ? await options.pool.query<{
          seq: string;
          at: Date;
          requestFacts: {
            id: string;
            model: string | null;
            input: number | null;
            output: number | null;
            status: string;
          }[];
        }>(
          `SELECT e.seq::text, e.occurred_at AS at, ARRAY(
          SELECT DISTINCT ON (t.request_id) jsonb_build_object('id',t.request_id,'model',t.model,'status',t.status,'input',t.input,'output',t.output) FROM agent_runs r
          JOIN agent_call_correlations c ON c.run_id=r.id AND c.kind='model'
          CROSS JOIN LATERAL (
            SELECT request_id,COALESCE(request_snapshot->>'logicalRequestId',request_id) AS logical_id,model_name AS model,status,
              CASE WHEN response_snapshot->>'usageReported'='true' OR prompt_tokens>0 THEN prompt_tokens END AS input,
              CASE WHEN response_snapshot->>'usageReported'='true' OR completion_tokens>0 THEN completion_tokens END AS output,0 AS priority
              FROM request_traces WHERE tenant_id=r.tenant_id
            UNION ALL SELECT request_id,COALESCE(logical_request_id,request_id),NULL,status,NULLIF(prompt_tokens,0),NULLIF(completion_tokens,0),1
              FROM trace_archive_ledger WHERE tenant_id=r.tenant_id
          ) t
          WHERE e.type='call.updated' AND e.payload->>'kind'='model'
            AND r.session_id=e.session_id AND r.tenant_id=$1 AND r.id=e.source_id AND c.call_id=e.payload->>'callId'
            AND (t.logical_id='attempt:'||c.attempt_id OR
              (starts_with(t.logical_id,'attempt:'||c.attempt_id||':recovery:') AND substring(t.logical_id FROM length('attempt:'||c.attempt_id||':recovery:') + 1) ~ '^[1-9][0-9]*$'))
          ORDER BY t.request_id,t.priority
        ) AS "requestFacts" FROM session_events e WHERE e.session_id=$2 AND e.seq=ANY($3::bigint[])`,
          [scope.tenantId, sessionId, page.events.map((event) => event.seq)]
        )
      : undefined;
    const bySeq = new Map(facts?.rows.map((row) => [row.seq, row]));
    const summary = (
      await listEnterpriseSessions(
        options.pool,
        actor.tenantId,
        options.workspaceId,
        sessionMonitorQuery.parse({}),
        sessionId
      )
    ).sessions.find((s) => s.id === sessionId);
    const messageIds = page.events.flatMap((event) =>
      before.position &&
      event.itemId &&
      contentVisible(
        before.position,
        event.audience ?? 'members',
        contentSourceInputSeq(event.payload)
      )
        ? [event.itemId]
        : []
    );
    const messageItems =
      messageIds.length && before.position
        ? (
            await options.store.listItems(scope, sessionId, { itemIds: messageIds, limit: 100 })
          ).filter(
            (item) =>
              (item.kind === 'agent_message' || item.kind === 'user_message') &&
              contentVisible(before.position!, item.audience, contentSourceInputSeq(item.payload))
          )
        : [];
    const hydrated =
      options.hydrateItems && messageItems.length
        ? await options.hydrateItems(scope, messageItems)
        : messageItems;
    const textByItem = new Map(
      hydrated.map((item) => [item.itemId, (item.payload as { text?: unknown } | null)?.text])
    );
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
                ? (event.itemId && field(textByItem.get(event.itemId))) ||
                  (event.type === 'question.asked'
                    ? field(payload['question'])
                    : event.type === 'input.accepted'
                      ? field(payload['excerpt'])
                      : undefined)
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
              requests: bySeq.get(String(event.seq))?.requestFacts.map((trace) => trace.id) ?? [],
              requestFacts: bySeq.get(String(event.seq))?.requestFacts ?? []
            };
          })
    };
  });
}
