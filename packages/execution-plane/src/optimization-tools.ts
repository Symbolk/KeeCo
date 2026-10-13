import { authoringRequirementsSchema } from '@keeco/authoring-guidance';
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  OptimizationError,
  budgetSchema,
  optimizationModelView,
  type OptimizationActor
} from '@keeco/optimization-runtime';
import type { createPersonalOptimizationServices } from './optimization-platform.js';
import type { NativeAgentToolContribution } from './native-agent-tools.js';
type Host = ReturnType<typeof createPersonalOptimizationServices>;
export function optimizationTools(host: Host) {
  return host.registry.list().flatMap((strategy) => {
    const prefix = strategy.command.replaceAll('-', '_');
    const own = async (actor: OptimizationActor, id: string) => {
      const job = await host.service.get(actor, id);
      if (job.kind !== strategy.kind) throw new OptimizationError('optimization_kind_mismatch');
      return job;
    };
    return [
      {
        name: `${prefix}_catalog`,
        display: { provider: strategy.title, operation: '查看可用资源' },
        description: `读取 /${strategy.command} 已授权的目标、评测套件名称和已有任务 ID 及版本。jobId 标识宿主任务，不是被优化资源的 ID。不暴露最终验证案例，全程留在当前会话。`,
        schema: z.strictObject({}),
        mutates: false,
        async run(actor: OptimizationActor, _input: Record<string, unknown>) {
          const catalog = await host.catalog(actor);
          return {
            ...catalog,
            jobs: (await host.service.list(actor))
              .filter((job) => job.kind === strategy.kind)
              .map((job) => ({
                id: job.id,
                version: job.version,
                state: job.state,
                requirement: job.origin.requirement,
                targetId: job.baseline?.entityId,
                targetName: job.baseline?.name
              }))
          };
        }
      },
      {
        name: `${prefix}_read`,
        display: { provider: strategy.title, operation: '读取优化进度' },
        description: `读取本会话持久化的优化进度及开发证据，不向模型返回最终隐藏验证集的诊断。`,
        schema: z.strictObject({ jobId: z.string().uuid().optional() }),
        mutates: false,
        async run(actor: OptimizationActor, input: Record<string, unknown>) {
          return input['jobId']
            ? { optimization: optimizationModelView(await own(actor, String(input['jobId']))) }
            : {
                optimizations: (await host.service.list(actor))
                  .filter((j) => j.kind === strategy.kind)
                  .map(optimizationModelView)
              };
        }
      },
      {
        name: `${prefix}_record_requirements`,
        display: { provider: strategy.title, operation: '记录需求' },
        description: `实验前记录简短需求、约束、有实质影响的待澄清项、明确拒答事项和假设。复用会话信息，不保存秘密、隐藏案例或发布授权。修改笔记后需要重新配置。此操作不会向用户提问。`,
        schema: z.strictObject({
          jobId: z.string().uuid(),
          expectedVersion: z.number().int().nonnegative(),
          requirements: authoringRequirementsSchema
        }),
        mutates: true,
        async run(actor: OptimizationActor, input: Record<string, unknown>) {
          await own(actor, String(input['jobId']));
          return {
            optimization: optimizationModelView(
              await host.service.recordRequirements(
                actor,
                String(input['jobId']),
                Number(input['expectedVersion']),
                authoringRequirementsSchema.parse(input['requirements'])
              )
            )
          };
        }
      },
      {
        name: `${prefix}_configure`,
        display: { provider: strategy.title, operation: '配置优化' },
        description: `为宿主已接收的优化任务配置已授权目标、已有评测套件和有限预算。使用 catalog/read 返回的任务 ID 及版本，不能把目标资源 ID 当成任务 ID。ID 或版本过期时，先读取当前任务再判断是否丢失。在当前会话右侧“产物与变更”准备卡片，窄屏通过顶部同名入口打开。用户从卡片开始真实实验及确认采用；模型工具不能启动付费试验或代为采用。不得伪造隐藏验证集，没有时请用户在卡片提供。`,
        schema: z.strictObject({
          jobId: z.string().uuid(),
          expectedVersion: z.number().int().nonnegative(),
          targetId: z.string().uuid(),
          suiteId: z.string().uuid(),
          budget: budgetSchema
        }),
        mutates: true,
        async run(actor: OptimizationActor, input: Record<string, unknown>) {
          await own(actor, String(input['jobId']));
          return {
            optimization: optimizationModelView(
              await host.service.configure(
                actor,
                String(input['jobId']),
                Number(input['expectedVersion']),
                {
                  targetId: String(input['targetId']),
                  suiteId: String(input['suiteId']),
                  budget: budgetSchema.parse(input['budget'])
                }
              )
            )
          };
        }
      }
    ];
  });
}
export function optimizationSessionOwnedTools(host: Host) {
  return optimizationTools(host).map((t) => t.name);
}
export function optimizationNativeTools(host: Host): NativeAgentToolContribution[] {
  return optimizationTools(host).map((tool) => ({
    id: tool.name,
    display: tool.display,
    description: tool.description,
    schema: tool.schema,
    sideEffect: tool.mutates ? 'idempotent' : 'none',
    async run(input, run) {
      const principal = run.input.principal,
        sessionId = run.input.sessionContext?.sessionId;
      if (principal?.subject.kind !== 'user' || !sessionId)
        throw new OptimizationError('optimization_session_required');
      return tool.run(
        { tenantId: principal.tenantId, userId: principal.subject.id, sessionId },
        input
      );
    }
  }));
}
export function createOptimizationMcpServer(host: Host, actor: OptimizationActor) {
  const server = new McpServer({ name: 'keeco-optimizers', version: '0.1.0' });
  for (const tool of optimizationTools(host))
    server.registerTool(
      tool.name,
      {
        title: `${tool.display.provider} · ${tool.display.operation}`,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { readOnlyHint: !tool.mutates, destructiveHint: false }
      },
      async (args: unknown) => {
        try {
          const result = await tool.run(actor, tool.schema.parse(args));
          return {
            structuredContent: result,
            content: [{ type: 'text' as const, text: JSON.stringify(result) }]
          };
        } catch {
          return { isError: true, content: [{ type: 'text' as const, text: '优化操作未完成' }] };
        }
      }
    );
  return server;
}
