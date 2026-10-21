import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AgentSessionDebugAuthority } from '@keeco/execution-plane';

/**
 * Draft plugin provider selections (the authoring picker's wire shape — the
 * same payload the candidate resolution endpoint accepts).
 */
const pluginSelectionSchema = z.object({
  bindingId: z.string().min(1),
  package: z
    .object({
      installationHandle: z.string().min(1),
      projectionDigest: z.string().min(1),
      componentKey: z.string().min(1),
      definitionRevisionDigest: z.string().min(1)
    })
    .optional(),
  providerRevisionId: z.string().min(1).optional()
});

/** T8 调试历史 view: the owner's debug conversations for one agent. */
export interface AgentSessionDebugHistoryPort {
  /** The API's single configured workspace — same value the session routes use. */
  readonly workspaceId: string;
  list(
    actor: { tenantId: string; userId: string },
    agentId: string,
    limit: number
  ): Promise<
    ReadonlyArray<{
      sessionId: string;
      title: string;
      lifecycle: string;
      updatedAt: string;
    }>
  >;
}

/** An explicit authoring endpoint; ordinary Agent and Session routes never resolve drafts. */
export function registerAgentSessionDebugRoutes(
  app: FastifyInstance,
  authority: AgentSessionDebugAuthority,
  history?: AgentSessionDebugHistoryPort,
  resolveActor: (
    request: FastifyRequest
  ) =>
    { tenantId: string; id: string } | null | Promise<{ tenantId: string; id: string } | null> = (
    request
  ) => request.sessionPrincipal?.user ?? null
) {
  app.post('/api/v1/agents/session-debug-snapshots', async (request, reply) => {
    const user = await resolveActor(request);
    if (!user) return reply.code(401).send({ code: 'unauthorized', message: '请先登录' });
    const parsed = z
      .strictObject({
        agentId: z.string().uuid(),
        spec: z.unknown(),
        boundWorkflowId: z.string().uuid().nullable().optional(),
        pluginSelections: z.array(pluginSelectionSchema).optional()
      })
      .safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({ code: 'invalid_request', message: '调试配置无效' });
    try {
      return reply.code(201).send(
        await authority.create(
          { tenantId: user.tenantId, userId: user.id },
          parsed.data.agentId,
          parsed.data.spec,
          (parsed.data.pluginSelections ?? []).map((selection) => ({
            bindingId: selection.bindingId,
            ...(selection.package !== undefined ? { package: selection.package } : {}),
            ...(selection.providerRevisionId !== undefined
              ? { providerRevisionId: selection.providerRevisionId }
              : {})
          })),
          parsed.data.boundWorkflowId
        )
      );
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'sandbox_unavailable') {
        return reply.code(422).send({
          code: 'sandbox_unavailable',
          message: '当前环境未提供智能体调试沙箱，无法按已开启的沙箱配置运行。'
        });
      }
      return reply.code(422).send({
        code: 'agent_debug_unavailable',
        message: error instanceof Error ? error.message : '无法创建调试快照'
      });
    }
  });

  // T8 调试历史: the caller's own debug conversations for one agent. Debug
  // sessions are excluded from ordinary listSessions by contract, so this is
  // the only surface that lists them — and only for the sealing owner.
  app.get('/api/v1/agents/session-debug-sessions', async (request, reply) => {
    const user = await resolveActor(request);
    if (!user) return reply.code(401).send({ code: 'unauthorized', message: '请先登录' });
    if (!history)
      return reply
        .code(503)
        .send({ code: 'debug_history_unavailable', message: '调试历史服务不可用' });
    const parsed = z
      .strictObject({
        agentId: z.string().uuid(),
        limit: z.coerce.number().int().min(1).max(100).optional()
      })
      .safeParse(request.query);
    if (!parsed.success)
      return reply.code(400).send({ code: 'invalid_request', message: '查询参数无效' });
    try {
      const sessions = await history.list(
        { tenantId: user.tenantId, userId: user.id },
        parsed.data.agentId,
        parsed.data.limit ?? 20
      );
      return reply.code(200).send({ sessions });
    } catch (error) {
      return reply.code(503).send({
        code: 'debug_history_unavailable',
        message: error instanceof Error ? error.message : '调试历史暂不可用'
      });
    }
  });
}
