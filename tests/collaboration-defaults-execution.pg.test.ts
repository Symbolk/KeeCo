import { Context } from 'cordis';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { PgRunStore } from '@keeco/agent-runtime';
import {
  CollaborationService,
  PgCollaborationStore,
  PgCollaborationDefaultsStore
} from '@keeco/collaboration';
import { composeExecutionWorker } from '@keeco/execution-plane';
import { buildApp } from '../apps/api/src/app.js';
import { RUNTIME_PROTOCOL } from '../apps/api/src/collaboration-ws.js';
import { executionPreferenceProfile } from './fixtures/model-parameters.js';

async function until(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 250; attempt++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('Execution did not converge');
}

async function command(
  socket: WebSocket,
  collaborationId: string,
  type: string,
  payload: unknown
): Promise<Record<string, unknown>> {
  const id = randomBytes(8).toString('hex');
  return new Promise((done, reject) => {
    const receive = (data: WebSocket.RawData) => {
      const frame = JSON.parse(String(data)) as Record<string, unknown>;
      if (frame['correlationId'] !== id) return;
      clearTimeout(timer);
      socket.off('message', receive);
      done(frame);
    };
    const timer = setTimeout(() => {
      socket.off('message', receive);
      reject(new Error('WS command timed out'));
    }, 5000);
    socket.on('message', receive);
    socket.send(
      JSON.stringify({
        version: 1,
        kind: 'command',
        id,
        type,
        scope: 'collaboration',
        collaborationId,
        payload
      })
    );
  });
}

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
describePg('persisted preferences through production API and independent worker', () => {
  it('consumes actor defaults, explicit overrides and frozen plans without rereading settings on recovery', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `defaults_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {});
    const requests: Record<string, unknown>[] = [];
    const provider = createServer(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += String(chunk);
      requests.push(JSON.parse(raw) as Record<string, unknown>);
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        })
      );
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Provider address missing');
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
    let socket: WebSocket | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const config = configSchema.parse({
        database,
        logging: { level: 'silent' },
        secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
      });
      api = await buildApp(config);
      const register = async (email: string) => {
        const result = await api!.app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email, password: 'preferences-test-password-123' }
        });
        expect(result.statusCode, result.body).toBe(201);
        const cookies = result.headers['set-cookie'];
        const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(';')[0];
        if (!cookie) throw new Error('Session missing');
        const headers = { cookie };
        const userId = (await api!.app.inject({ url: '/api/v1/me', headers })).json().id as string;
        return { headers, userId, tenantId: result.json().tenantId as string };
      };
      const owner = await register('defaults-owner@example.test');
      const other = await register('defaults-other@example.test');
      const { headers } = owner;
      const canonical = '/api/v1/collaboration-defaults';
      const legacy = '/api/self/v1/collaboration-defaults';
      expect((await api.app.inject({ url: canonical })).statusCode).toBe(401);
      expect((await api.app.inject({ url: canonical, headers })).json()).toMatchObject({
        modelPreference: '',
        pluginIds: []
      });
      const connected = await api.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers,
        payload: {
          providerKey: 'preferences',
          name: 'Preferences',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: 'fixture-key'
        }
      });
      expect(connected.statusCode, connected.body).toBe(201);
      for (const model of ['a', 'b']) {
        const created = await api.app.inject({
          method: 'POST',
          url: '/api/v1/models?scope=own',
          headers,
          payload: {
            providerId: connected.json().data.id,
            modelId: `model-${model}`,
            upstreamModelId: `upstream-${model}`,
            displayName: model,
            protocolCapabilities: {
              'openai.chat': { parameterProfile: executionPreferenceProfile }
            }
          }
        });
        expect(created.statusCode, created.body).toBe(201);
      }
      const initial = {
        modelPreference: 'model-a',
        permissionMode: 'always_ask' as const,
        thinkingEffort: 'high' as const,
        speedPreference: 'fast' as const,
        pluginIds: []
      };
      const changed = {
        modelPreference: 'model-b',
        permissionMode: 'full_access' as const,
        thinkingEffort: 'low' as const,
        speedPreference: 'stable' as const,
        pluginIds: []
      };
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: `${legacy}/update`,
            headers,
            payload: initial
          })
        ).json()
      ).toEqual(initial);
      expect((await api.app.inject({ url: canonical, headers })).json()).toEqual(initial);
      expect(
        (await api.app.inject({ url: legacy, headers: other.headers })).json().modelPreference
      ).toBe('');
      const created = await api.app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers,
        payload: { kind: 'group', purpose: 'general', title: 'Preferences', ownerId: owner.userId }
      });
      expect(created.statusCode, created.body).toBe(201);
      const collaborationId = created.json().collaboration.collaborationId as string;
      const store = new PgCollaborationStore(pool);
      const ledger = new PgRunStore(pool);
      const runsUrl = `/api/v1/collaborations/${collaborationId}/runs`;
      const rawInput = { requestKey: 'default-from-settings', prompt: 'Use saved preferences' };
      const submitted = await api.app.inject({
        method: 'POST',
        url: runsUrl,
        headers,
        payload: rawInput
      });
      expect(submitted.statusCode, submitted.body).toBe(202);
      await until(
        async () =>
          requests.length === 1 &&
          (await pool.query("SELECT 1 FROM agent_runs WHERE status='succeeded'")).rowCount === 1
      );
      expect(requests[0]).toMatchObject({
        model: 'upstream-a',
        reasoning_effort: 'high',
        service_tier: 'priority'
      });
      const admitted = await store.getOuterRun(submitted.json().run.runId);
      expect(admitted?.approvalMode).toBe('always_ask');
      expect((await ledger.getRun(admitted!.innerRunId!))?.input.approvalMode).toBe('always_ask');
      const origin = await api.app.listen({ host: '127.0.0.1', port: 0 });
      socket = new WebSocket(
        `${origin.replace('http:', 'ws:')}/api/self/v1/collaboration-runtime-channel`,
        RUNTIME_PROTOCOL,
        { headers: { ...headers, origin } }
      );
      await new Promise<void>((done, reject) => {
        socket!.once('open', done);
        socket!.once('error', reject);
      });
      const drafted = await command(socket, collaborationId, 'plan.draft', {
        requestKey: 'default-plan',
        goal: 'Freeze settings'
      });
      expect(drafted['kind'], JSON.stringify(drafted)).toBe('ack');
      const plan = (
        drafted['payload'] as { plan: { ref: unknown; content: Record<string, unknown> } }
      ).plan;
      expect(plan.content['modelSelection']).toMatchObject({
        identifier: 'model-a',
        thinkingEffort: 'high',
        speedPreference: 'fast'
      });
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: `${canonical}/update`,
            headers,
            payload: changed
          })
        ).statusCode
      ).toBe(200);
      expect(
        (await api.app.inject({ method: 'POST', url: runsUrl, headers, payload: rawInput })).json()
          .run.runId
      ).toBe(admitted!.id);
      expect(
        (await command(socket, collaborationId, 'plan.confirm', { ref: plan.ref }))['kind']
      ).toBe('ack');
      await until(
        async () =>
          requests.length === 2 &&
          (await pool.query("SELECT 1 FROM agent_runs WHERE status='succeeded'")).rowCount === 2
      );
      expect(requests[1]).toMatchObject({
        model: 'upstream-a',
        reasoning_effort: 'high',
        service_tier: 'priority'
      });
      const latest = await api.app.inject({
        method: 'POST',
        url: runsUrl,
        headers,
        payload: { ...rawInput, requestKey: 'updated-settings' }
      });
      expect(latest.statusCode, latest.body).toBe(202);
      await until(async () => requests.length === 3);
      expect(requests[2]).toMatchObject({
        model: 'upstream-b',
        reasoning_effort: 'low',
        service_tier: 'default'
      });
      const overridden = await command(socket, collaborationId, 'run.start', {
        requestKey: 'explicit-preferences',
        input: { text: 'Explicit wins' },
        modelPreference: 'model-a',
        permissionMode: 'on_demand',
        thinkingEffort: 'standard',
        speedPreference: 'balanced',
        modelParameters: { 'reasoning.effort': 'high' }
      });
      expect(overridden['kind'], JSON.stringify(overridden)).toBe('ack');
      await until(async () => requests.length === 4);
      expect(requests[3]).toMatchObject({
        model: 'upstream-a',
        reasoning_effort: 'high',
        service_tier: 'auto'
      });
      const overrideRun = await store.getOuterRunByRequestKey(
        { tenantId: owner.tenantId, workspaceId: config.runtime.workspaceId },
        collaborationId,
        'explicit-preferences'
      );
      expect(overrideRun?.approvalMode).toBe('on_demand');
      const reopened = await api.app.inject({
        url: `/api/self/v1/collaboration-run?collaborationId=${collaborationId}&runId=${overrideRun!.id}`,
        headers
      });
      expect(reopened.statusCode).toBe(200);
      expect(reopened.json()).toMatchObject({
        modelPreference: 'model-a',
        thinkingEffort: 'standard',
        speedPreference: 'balanced',
        modelParameters: { 'reasoning.effort': 'high', 'execution.speed': 'balanced' }
      });
      const native = await api.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers,
        payload: {
          idempotencyKey: 'native-preferences',
          prompt: 'Native preferences',
          modelPreference: 'model-a',
          thinkingEffort: 'standard',
          speedPreference: 'stable'
        }
      });
      expect(native.statusCode, native.body).toBe(202);
      await until(
        async () =>
          requests.length === 5 &&
          (await pool.query("SELECT 1 FROM agent_runs WHERE status='succeeded'")).rowCount === 5
      );
      expect(requests[4]).toMatchObject({
        model: 'upstream-a',
        reasoning_effort: 'medium',
        service_tier: 'default'
      });
      socket.close();
      await new Promise<void>((done) => socket!.once('close', () => done()));
      socket = undefined;
      await api.app.close();
      api = undefined;

      const defaults = new PgCollaborationDefaultsStore(pool);
      await defaults.write({ tenantId: owner.tenantId, userId: owner.userId }, initial);
      worker = await composeExecutionWorker({ context: new Context(), config });
      const scope = { tenantId: owner.tenantId, workspaceId: config.runtime.workspaceId };
      const principal = {
        subjectKind: 'user' as const,
        subjectId: owner.userId,
        source: 'ws-session'
      };
      const service = new CollaborationService({
        store,
        runs: worker.service,
        runLedger: ledger,
        scope,
        defaults
      });
      const draft = await service.draftPlan({
        collaborationId,
        requestKey: 'worker-defaults',
        goal: 'Recover frozen defaults',
        principal
      });
      if (draft.outcome !== 'drafted') throw new Error(JSON.stringify(draft));
      const ref = {
        planId: draft.plan.planId,
        planRevision: draft.plan.planRevision,
        digest: draft.plan.digest
      };
      await defaults.write({ tenantId: owner.tenantId, userId: owner.userId }, changed);
      const admit = store.admitEntryPlan.bind(store);
      vi.spyOn(store, 'admitEntryPlan').mockImplementationOnce(async (input) => {
        await admit(input);
        throw new Error('lost acknowledgment');
      });
      await expect(service.confirmPlan(collaborationId, ref, principal)).rejects.toThrow(
        'lost acknowledgment'
      );
      const accepted = await store.getEntryPlan(collaborationId, ref.planId, ref.planRevision);
      expect((await store.getOuterRun(accepted!.confirmedRunId!))?.innerRunId).toBeNull();
      await worker.close();
      worker = await composeExecutionWorker({ context: new Context(), config });
      const unavailableDefaults = {
        read: vi.fn().mockRejectedValue(new Error('settings offline')),
        write: defaults.write.bind(defaults)
      };
      const replacement = new CollaborationService({
        store: new PgCollaborationStore(pool),
        runs: worker.service,
        runLedger: ledger,
        scope,
        defaults: unavailableDefaults
      });
      expect(await replacement.confirmPlan(collaborationId, ref, principal)).toMatchObject({
        outcome: 'confirmed',
        created: false
      });
      await replacement.reconcileAll();
      await worker.runOnce();
      await replacement.reconcileAll();
      expect((await store.getOuterRun(accepted!.confirmedRunId!))?.status).toBe('succeeded');
      expect(requests).toHaveLength(6);
      expect(requests[5]).toMatchObject({
        model: 'upstream-a',
        reasoning_effort: 'high',
        service_tier: 'priority'
      });
      expect(unavailableDefaults.read).not.toHaveBeenCalled();
      expect(
        (await pool.query('SELECT 1 FROM usage_events WHERE tenant_id=$1', [owner.tenantId]))
          .rowCount
      ).toBe(6);
      expect(
        (await pool.query('SELECT 1 FROM request_traces WHERE tenant_id=$1', [owner.tenantId]))
          .rowCount
      ).toBe(6);
      expect(await defaults.read({ tenantId: owner.tenantId, userId: owner.userId })).toEqual(
        changed
      );
    } finally {
      vi.restoreAllMocks();
      socket?.terminate();
      await worker?.close();
      await api?.app.close();
      await new Promise<void>((done) => provider.close(() => done()));
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  }, 30_000);
});
