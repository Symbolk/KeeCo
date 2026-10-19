import { z } from 'zod';
import type { RunRecord } from '@keeco/agent-runtime';
import type { AgentAuthoringService } from '@keeco/agent-platform';
import type { BuiltinToolContribution } from '../types.js';
import type { AuthoringActor, AuthoringActorGate } from '../authoring/gate.js';

/**
 * `agent-authoring.*`: the five agent-design draft operations the model may
 * call. Publication, admission decisions and execution stay separate
 * human-owned workflows — saving a draft never publishes or runs it.
 */

export interface AgentAuthoringHost {
  agents: Pick<
    AgentAuthoringService,
    'listAgents' | 'getAgent' | 'getDraft' | 'createAgent' | 'updateDraft' | 'validateDraft'
  >;
  actor: AuthoringActorGate;
}

const title = '智能体设计';
const operations: Record<string, string> = {
  list: '查找',
  read: '读取草稿',
  create: '创建草稿',
  update_draft: '修改草稿',
  validate: '校验草稿'
};

export function agentAuthoringTools(host: AgentAuthoringHost): BuiltinToolContribution[] {
  const key = z.strictObject({ id: z.string().uuid() });
  const definition = (
    operation: string,
    description: string,
    schema: z.ZodObject,
    mutates: boolean,
    execute: (
      input: Record<string, unknown>,
      who: AuthoringActor,
      dispatch?: { readonly callId: string },
      run?: RunRecord
    ) => Promise<Record<string, unknown>>
  ): BuiltinToolContribution => ({
    id: `agent-authoring.${operation}`,
    display: { provider: title, operation: operations[operation]! },
    description,
    schema,
    sideEffect: mutates ? 'idempotent' : 'none',
    async run(input, run, signal, dispatch) {
      signal?.throwIfAborted();
      const who = await host.actor(run);
      const result = await execute(input, who, dispatch, run);
      // A membership removal while reading must not publish the content.
      await host.actor(run);
      signal?.throwIfAborted();
      return result;
    }
  });
  return [
    definition(
      'list',
      '发现当前执行资源范围内可管理的智能体设计，返回最新记录；不会执行或发布。',
      z.strictObject({ limit: z.number().int().min(1).max(200).default(50) }),
      false,
      async (input, who) => ({
        items: await host.agents.listAgents(who.tenantId, { limit: Number(input.limit) })
      })
    ),
    definition(
      'read',
      '读取智能体设计元数据和当前草稿，包括修改必需的 version。',
      key,
      false,
      async (input, who) => ({
        record: await host.agents.getAgent(who.tenantId, String(input.id)),
        draft: await host.agents.getDraft(who.tenantId, String(input.id))
      })
    ),
    definition(
      'create',
      '创建智能体设计草稿。spec 采用领域规范；省略时由后端创建空白草稿。返回后端分配的 ID；不发布、不启动。',
      z.strictObject({
        displayName: z.string().trim().min(1).max(256),
        spec: z.record(z.string(), z.unknown()).optional()
      }),
      true,
      async (input, who, dispatch, run) => {
        if (!dispatch || !run) throw new Error('authoring_call_required');
        const args = {
          ...who,
          name: String(input.displayName),
          ...(input.spec ? { spec: input.spec } : {}),
          idempotencyKey: `system-authoring:${run.id}:${dispatch.callId}`
        };
        return await host.agents.createAgent(args);
      }
    ),
    definition(
      'update_draft',
      '修改智能体设计草稿，expectedVersion 必须来自最近读取，冲突时重新读取。不绕过发布审批。',
      key.extend({
        expectedVersion: z.number().int().positive(),
        spec: z.record(z.string(), z.unknown())
      }),
      true,
      async (input, who) => ({
        draft: await host.agents.updateDraft({
          ...who,
          agentId: String(input.id),
          expectedVersion: Number(input.expectedVersion),
          spec: input.spec
        })
      })
    ),
    definition(
      'validate',
      '校验智能体设计当前草稿，返回真实规范诊断；不等于测试运行或准入通过。',
      key,
      false,
      async (input, who) => ({
        issues: await host.agents.validateDraft(who.tenantId, String(input.id))
      })
    )
  ];
}
