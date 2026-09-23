import {
  AgentRunService,
  PgRunStore,
  LocalTrustedTarget,
  EchoModelAdapter
} from '@keeco/agent-runtime';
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
    expect(executionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);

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

  it('projects native operations, enforces owner isolation and atomically cancels the observed version', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Database required');
    const schema = 'execution_view_' + randomBytes(8).toString('hex');
    const pool = createPool({ ...fileConfig.database, schema }, () => {});
    cleanup.push(() => pool.end());
    cleanup.push(() => pool.query('DROP SCHEMA "' + schema + '" CASCADE'));
    await migrate(pool, resolve('migrations'), schema);
    const ledger = new PgRunStore(pool);
    const runs = new AgentRunService({
      store: ledger,
      authority: 'test',
      scope: { tenantId: 'owner-tenant', workspaceId: 'default' },
      targets: [new LocalTrustedTarget(new EchoModelAdapter(), [])],
      principalScope: true
    });
    let actor = { tenantId: 'owner-tenant', userId: 'owner-user' };
    const accepted = await runs.submit(
      { idempotencyKey: 'native-view-cancel', prompt: 'Pending native operation' },
      {
        principal: {
          tenantId: actor.tenantId,
          workspaceId: 'default',
          subject: { kind: 'user', id: actor.userId },
          source: 'http-session',
          delegatedBy: null
        }
      }
    );
    if (accepted.outcome !== 'created') throw new Error('Run missing');
    const executionId = 'aexec_projection';
    await pool.query(
      'INSERT INTO agent_executions(id,tenant_id,agent_id,created_by,native_run_id,workspace_id) VALUES($1,$2,$3,$4,$5,$6)',
      [executionId, actor.tenantId, 'fixture-agent', actor.userId, accepted.run.id, 'default']
    );
    const app = Fastify();
    cleanup.push(() => app.close());
    registerRuntimeExecRoutes(app, {
      pool,
      ledger,
      runs,
      workspaceId: 'default',
      authorize: async () => true,
      resolveActor: () => actor
    });
    const oldPath = '/api/runtime/v1/agent-executions';
    const newPath = '/api/v1/agent-executions';
    expect(
      (await app.inject({ method: 'POST', url: oldPath, payload: { agentId: 'not-real' } }))
        .statusCode
    ).toBe(501);
    expect((await pool.query('SELECT 1 FROM agent_executions')).rowCount).toBe(1);
    const detail = await app.inject({ url: oldPath + '/detail?executionID=' + executionId });
    expect(detail.json()).toMatchObject({
      id: executionId,
      status: 'running',
      nativeRunId: accepted.run.id
    });
    expect(
      (await app.inject({ url: newPath + '/detail?executionID=' + executionId })).json()
    ).toEqual(detail.json());
    const observation = await app.inject({
      url: oldPath + '/observation?executionID=' + executionId
    });
    expect(observation.json().operations).toMatchObject([
      { kind: 'model_call', status: 'pending', hasResult: false, turn: 0, generation: 1 }
    ]);
    expect(
      (await app.inject({ url: oldPath + '/result?executionID=' + executionId })).statusCode
    ).toBe(409);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: oldPath + '/plugins/revisions',
          payload: { executionId, attachPluginIds: ['other'] }
        })
      ).statusCode
    ).toBe(409);
    expect((await pool.query('SELECT 1 FROM agent_execution_plugin_pins')).rowCount).toBe(0);
    for (const foreign of [
      { tenantId: 'other-tenant', userId: 'owner-user' },
      { tenantId: 'owner-tenant', userId: 'other-user' }
    ]) {
      actor = foreign;
      for (const suffix of ['detail', 'observation', 'result', 'plugins'])
        expect(
          (await app.inject({ url: newPath + '/' + suffix + '?executionID=' + executionId }))
            .statusCode
        ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: newPath + '/cancel?executionID=' + executionId,
            payload: { expectedVersion: detail.json().version }
          })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: newPath + '/plugins/revisions',
            payload: { executionId }
          })
        ).statusCode
      ).toBe(404);
    }
    actor = { tenantId: 'owner-tenant', userId: 'owner-user' };
    const stale = await app.inject({
      method: 'POST',
      url: newPath + '/cancel?executionID=' + executionId,
      payload: { expectedVersion: detail.json().version + 1 }
    });
    expect(stale.statusCode).toBe(409);
    expect((await ledger.getRun(accepted.run.id))?.status).toBe('running');
    const outcomes = await Promise.all(
      [1, 2].map(() =>
        app.inject({
          method: 'POST',
          url: oldPath + '/cancel?executionID=' + executionId,
          payload: { expectedVersion: detail.json().version }
        })
      )
    );
    expect(outcomes.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect((await ledger.getRun(accepted.run.id))?.status).toBe('canceled');
    expect(
      (await pool.query('SELECT 1 FROM agent_attempts WHERE run_id=$1', [accepted.run.id])).rowCount
    ).toBe(0);
    await pool.query(
      "INSERT INTO agent_executions(id,tenant_id,agent_id,created_by,status,result) VALUES('historical',$1,'old-agent',$2,'succeeded','preserved')",
      [actor.tenantId, actor.userId]
    );
    expect(
      (await app.inject({ url: newPath + '/detail?executionID=historical' })).json()
    ).toMatchObject({ executionSource: 'historical-record', status: 'succeeded' });
    expect((await app.inject({ url: newPath + '/result?executionID=historical' })).json()).toEqual({
      executionId: 'historical',
      payload: 'preserved'
    });
  });
});
