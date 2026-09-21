import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerRuntimeExecRoutes } from '../apps/api/src/runtime-executions.js';

/**
 * Workflow executions surface against real PostgreSQL (migration 0063
 * tables): trigger creates a real tracked row, list/detail/observation/
 * result project its actual state, cancel moves it terminal (a second
 * cancel honestly 404s), and effects/signals/question-answer answer the
 * documented bounded 503 until the workflow runtime adapters compose.
 * Live-stack verification of the same contract lives in
 * scripts/acceptance/p19-live-batch16-executions.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('workflow executions surface (PostgreSQL)', () => {
  it('serves the trigger/projections/cancel chain and the honest boundaries', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);

    const app: FastifyInstance = Fastify({ logger: false });
    registerRuntimeExecRoutes(app, {
      pool,
      authorize: async () => true,
      resolveActor: () => ({ tenantId: 'local', userId: 'usr-exec-test' })
    });
    cleanup.push(() => app.close());
    await app.ready();

    const runId = randomBytes(4).toString('hex');
    const started = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/executions',
      payload: { workflowId: `wf_it_${runId}` }
    });
    expect(started.statusCode).toBe(201);
    const executionId = started.json().id as string;
    expect(executionId).toMatch(/^wexec_/);

    const listed = await app.inject({ url: '/api/runtime/v1/executions' });
    expect(listed.statusCode).toBe(200);
    expect((listed.json().items as { id: string }[]).some((item) => item.id === executionId)).toBe(
      true
    );

    const detail = await app.inject({
      url: `/api/runtime/v1/executions/detail?executionID=${executionId}`
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().id).toBe(executionId);
    expect(
      (
        await app.inject({
          url: '/api/runtime/v1/executions/detail?executionID=wexec_absent_it'
        })
      ).statusCode
    ).toBe(404);

    const observation = await app.inject({
      url: `/api/runtime/v1/executions/observation?executionID=${executionId}`
    });
    expect(observation.statusCode).toBe(200);
    expect(observation.json().execution.id).toBe(executionId);
    expect(Array.isArray(observation.json().events)).toBe(true);

    const result = await app.inject({
      url: `/api/runtime/v1/executions/result?executionID=${executionId}`
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({ executionId, status: 'pending', result: null });

    const cancelled = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/executions/cancel',
      payload: { executionID: executionId }
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('cancelled');
    const cancelAgain = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/executions/cancel',
      payload: { executionID: executionId }
    });
    expect(cancelAgain.statusCode).toBe(404);

    for (const [method, path, code] of [
      ['GET', '/api/runtime/v1/executions/effects/resolve', 'effects_unavailable'],
      ['POST', '/api/runtime/v1/executions/effects/resolve', 'effects_unavailable'],
      ['POST', '/api/runtime/v1/executions/signals', 'signals_unavailable'],
      ['POST', '/api/runtime/v1/executions/question-answer', 'signals_unavailable']
    ] as const) {
      const response = await app.inject({
        method,
        url: path,
        ...(method === 'POST' ? { payload: {} } : {})
      });
      expect(response.statusCode).toBe(503);
      expect(response.json().error.code).toBe(code);
    }
  });

  it('serves the agent executions chain with plugin pins and terminal cancel', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);

    const app: FastifyInstance = Fastify({ logger: false });
    registerRuntimeExecRoutes(app, {
      pool,
      authorize: async () => true,
      resolveActor: () => ({ tenantId: 'local', userId: 'usr-exec-test' })
    });
    cleanup.push(() => app.close());
    await app.ready();

    const runId = randomBytes(4).toString('hex');
    const started = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/agent-executions',
      payload: { agentId: `ag_it_${runId}`, triggerKind: 'manual' }
    });
    expect(started.statusCode).toBe(201);
    const executionId = started.json().id as string;
    expect(executionId).toMatch(/^aexec_/);

    const detail = await app.inject({
      url: `/api/runtime/v1/agent-executions/detail?executionID=${executionId}`
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().agentId).toBe(`ag_it_${runId}`);
    expect(
      (
        await app.inject({
          url: '/api/runtime/v1/agent-executions/detail?executionID=aexec_absent_it'
        })
      ).statusCode
    ).toBe(404);

    const observation = await app.inject({
      url: `/api/runtime/v1/agent-executions/observation?executionID=${executionId}`
    });
    expect(observation.statusCode).toBe(200);
    expect(observation.json().execution.id).toBe(executionId);

    const result = await app.inject({
      url: `/api/runtime/v1/agent-executions/result?executionID=${executionId}`
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({ executionId, status: 'pending' });

    const pin = await app.inject({
      method: 'POST',
      url: '/api/runtime/v1/agent-executions/plugins/revisions',
      payload: { executionID: executionId, pluginKey: `it-plugin-${runId}`, revision: 'rev-1' }
    });
    expect(pin.statusCode).toBe(200);
    const pins = await app.inject({
      url: `/api/runtime/v1/agent-executions/plugins?executionID=${executionId}`
    });
    expect(pins.statusCode).toBe(200);
    expect(
      (pins.json().plugins as { key: string; revision: string }[]).some(
        (p) => p.key === `it-plugin-${runId}` && p.revision === 'rev-1'
      )
    ).toBe(true);

    const cancelled = await app.inject({
      method: 'POST',
      url: `/api/runtime/v1/agent-executions/cancel?executionID=${executionId}`
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json().status).toBe('cancelled');
    const cancelAgain = await app.inject({
      method: 'POST',
      url: `/api/runtime/v1/agent-executions/cancel?executionID=${executionId}`
    });
    expect(cancelAgain.statusCode).toBe(404);
  });
});
