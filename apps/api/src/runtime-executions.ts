import {
  registerAgentExecutionRoutes,
  type AgentExecutionRoutesOptions
} from './native-agent-executions.js';
import {
  registerWorkflowExecutionRoutes,
  type WorkflowExecutionRouteOptions
} from './workflow-executions.js';
import { PgWorkflowExecutionStore } from '@keeco/execution-plane';
import { PgAgentPlatformStore } from '@keeco/plugins/builtin/agents';
import type { FastifyInstance } from 'fastify';

export interface RuntimeExecRouteOptions extends AgentExecutionRoutesOptions {
  workflowRuntime?: NonNullable<WorkflowExecutionRouteOptions['workflowRuntime']> | null;
  wakeWorkflow?: () => void;
  authorize: WorkflowExecutionRouteOptions['authorize'];
}

/** Online host composition; workflow HTTP behavior is shared with other storage hosts. */
export function registerRuntimeExecRoutes(
  app: FastifyInstance,
  options: RuntimeExecRouteOptions
): void {
  registerAgentExecutionRoutes(app, options);
  registerWorkflowExecutionRoutes(app, {
    ...options,
    executions: new PgWorkflowExecutionStore(options.pool),
    platform: new PgAgentPlatformStore(options.pool),
    async sessionId(actor, execution) {
      if (!execution.agentRunId) return null;
      const result = await options.pool.query<{ id: string }>(
        `SELECT s.id FROM agent_runs r
         JOIN sessions s ON s.id=r.session_id AND s.tenant_id=r.tenant_id
         WHERE r.id=$1 AND r.tenant_id=$2 AND s.lifecycle<>'tombstoned'
           AND EXISTS (SELECT 1 FROM session_memberships m
             WHERE m.session_id=s.id AND m.tenant_id=s.tenant_id
               AND m.principal_type='human' AND m.principal_id=$3 AND m.status='active')`,
        [execution.agentRunId, actor.tenantId, actor.userId]
      );
      return result.rows[0]?.id ?? null;
    }
  });
}
