import Fastify from 'fastify';
import type { Pool } from 'pg';
import type { PgWorkflowRuntime } from '@keeco/execution-plane';
import { describe, it, expect } from 'vitest';
import { registerRuntimeExecRoutes } from '../apps/api/src/runtime-executions.js';

// The route reads ownership before invoking an interaction. Keep the tenant and
// execution id predicates in the fixture so foreign or missing rows fail closed.
function executionPool(tenantId: string, userId: string): Pool {
  return {
    query: async (_sql: string, [tenant, id]: string[]) => ({
      rows: tenant === tenantId && id === 'e' ? [{ id, tenant_id: tenant, created_by: userId }] : []
    })
  } as unknown as Pool;
}

describe('CR06 authenticated workflow interaction routes', () => {
  it('uses actor tenant/user, answers through durable port and maps version conflict', async () => {
    const calls: unknown[][] = [];
    const runtime = {
      graph: {
        interactions: {
          async signal(...args: unknown[]) {
            calls.push(args);
            return { status: 'signalled', version: 2 };
          },
          async decide() {
            throw Object.assign(new Error('Changed'), { code: 'workflow_interaction_conflict' });
          }
        }
      }
    } as unknown as PgWorkflowRuntime;
    const app = Fastify();
    registerRuntimeExecRoutes(app, {
      pool: executionPool('actor-tenant', 'actor-user'),
      workflowRuntime: runtime,
      resolveActor: () => ({ tenantId: 'actor-tenant', userId: 'actor-user' }),
      authorize: async () => true
    });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/runtime/v1/executions/question-answer?executionID=e',
        payload: {
          tenantId: 'forged',
          waitSubscriptionId: 'wait',
          answer: 'yes',
          expectedVersion: 1
        }
      });
      expect(response.statusCode).toBe(200);
      expect(calls[0]?.slice(0, 3)).toEqual(['actor-tenant', 'e', 'actor-user']);
      expect(calls[0]?.[4]).toBe(true);
      const foreign = await app.inject({
        method: 'POST',
        url: '/api/runtime/v1/executions/question-answer?executionID=other',
        payload: { answer: 'yes', expectedVersion: 1 }
      });
      expect(foreign.statusCode).toBe(404);
      expect(calls).toHaveLength(1);
      const conflict = await app.inject({
        method: 'POST',
        url: '/api/runtime/v1/human-tasks/decisions?humanTaskID=wait',
        payload: {}
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json().error.code).toBe('workflow_interaction_conflict');
    } finally {
      await app.close();
    }
  });
  it.each([false, true])(
    'requires authentication and management permission for effect resolution, authenticated=%s',
    async (authenticated) => {
      const app = Fastify();
      let invoked = false;
      let permission = '';
      registerRuntimeExecRoutes(app, {
        pool: {} as Pool,
        workflowRuntime: {
          graph: {
            interactions: {
              async resolveEffect() {
                invoked = true;
              }
            }
          }
        } as unknown as PgWorkflowRuntime,
        resolveActor: () => (authenticated ? { tenantId: 't', userId: 'u' } : null),
        authorize: async (_actor, p) => {
          permission = p;
          return false;
        }
      });
      try {
        const response = await app.inject({
          method: 'POST',
          url: '/api/runtime/v1/executions/effects/resolve?executionID=e',
          payload: {}
        });
        expect(response.statusCode).toBe(authenticated ? 403 : 401);
        expect(invoked).toBe(false);
        if (authenticated) expect(permission).toBe('agent.manage');
      } finally {
        await app.close();
      }
    }
  );
  it('refuses malformed interaction bodies before invoking the port', async () => {
    const app = Fastify();
    registerRuntimeExecRoutes(app, {
      pool: executionPool('t', 'u'),
      workflowRuntime: { graph: { interactions: {} } } as PgWorkflowRuntime,
      resolveActor: () => ({ tenantId: 't', userId: 'u' }),
      authorize: async () => true
    });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/runtime/v1/executions/signals?executionID=e',
        payload: []
      });
      expect(response.statusCode).toBe(422);
    } finally {
      await app.close();
    }
  });
});
