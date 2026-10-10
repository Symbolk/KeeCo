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
        display: { provider: strategy.titleEn ?? strategy.title, operation: 'catalog' },
        description: `Read authorized targets, suite names and existing job IDs/versions for /${strategy.command}. A job ID identifies the host task, not the resource being optimized. Does not expose final validation cases. Keep work in the current conversation.`,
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
        display: { provider: strategy.titleEn ?? strategy.title, operation: 'read' },
        description:
          'Read durable optimization progress and development evidence in this conversation. No final hidden-set diagnostics are returned to the model.',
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
        display: { provider: strategy.titleEn ?? strategy.title, operation: 'record requirements' },
        description:
          'Record concise requirements, constraints, meaningful open questions, explicit declined topics and assumptions before an experiment. Reuse conversation information; never store secrets, hidden cases, or publication authorization. Changed notes require reconfiguration. Does not ask the user a question.',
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
        display: { provider: strategy.titleEn ?? strategy.title, operation: 'configure' },
        description:
          'Configure the existing host-accepted optimization job with an authorized target, existing evaluation suite and bounded budget. Use the job ID and version returned by catalog/read, never the target resource ID as the job ID. If a version or ID is stale, read the current tasks before concluding a task is missing. This prepares an in-conversation card. User starts the measured experiment and adopts a candidate from that card. No model tool can start paid trials or adopt. Never fabricate a hidden validation set; ask the user to supply one in the card if none exists.',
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
