import { Context } from 'cordis';
import { reasoningProfile } from './fixtures/model-parameters.js';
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
  type EntryPlanRecord
} from '@keeco/collaboration';
import { composeExecutionWorker } from '@keeco/execution-plane';
import { buildApp } from '../apps/api/src/app.js';
import { RUNTIME_PROTOCOL } from '../apps/api/src/collaboration-ws.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const refOf = (plan: EntryPlanRecord) => ({
  planId: plan.planId,
  planRevision: plan.planRevision,
  digest: plan.digest
});
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 250; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('Execution did not converge');
}
function send(
  socket: WebSocket,
  collaborationId: string,
  type: string,
  payload: unknown
): Promise<Record<string, unknown>> {
  const id = randomBytes(8).toString('hex');
  return new Promise((resolveResult, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', receive);
      reject(new Error('WS command timed out'));
    }, 5000);
    const receive = (data: WebSocket.RawData) => {
      const frame = JSON.parse(String(data)) as Record<string, unknown>;
      if (frame['correlationId'] !== id) return;
      clearTimeout(timer);
      socket.off('message', receive);
      resolveResult(frame);
    };
    socket.on('message', receive);
    socket.send(
      JSON.stringify({
        version: 1,
        kind: 'command',
        type,
        id,
        scope: 'collaboration',
        collaborationId,
        payload
      })
    );
  });
}

describePg('authorized model selection through production assemblies', () => {
  it('honors HTTP/WS selections, seals plan choices, refuses drift and recovers the same model in a replacement worker', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `model_choice_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {});
    const requests: {
      model: string;
      messages: unknown[];
      reasoning_effort?: string;
      tier?: string;
    }[] = [];
    const provider = createServer(async (request, response) => {
      let raw = '';
      for await (const chunk of request) raw += String(chunk);
      const body = JSON.parse(raw) as { model: string; messages: unknown[] };
      requests.push({ ...body, tier: request.headers['x-model-tier'] as string });
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          id: 'choice-response',
          object: 'chat.completion',
          model: body.model,
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: `selected:${body.model}` },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        })
      );
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Provider socket required');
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
      const registered = await api.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'choice@example.test', password: 'model-choice-password-123' }
      });
      expect(registered.statusCode, registered.body).toBe(201);
      const cookies = registered.headers['set-cookie'];
      const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(';')[0];
      if (!cookie) throw new Error('No session');
      const headers = { cookie };
      const tenantId = registered.json().tenantId as string;
      const actor = (await api.app.inject({ url: '/api/v1/me', headers })).json().id as string;
      const connection = await api.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers,
        payload: {
          providerKey: 'choice',
          name: 'Choice',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: 'fixture-key'
        }
      });
      expect(connection.statusCode, connection.body).toBe(201);
      const catalogIds: string[] = [];
      for (const name of ['a', 'b']) {
        const created = await api.app.inject({
          method: 'POST',
          url: '/api/v1/models?scope=own',
          headers,
          payload: {
            providerId: connection.json().data.id,
            modelId: `choice-${name}`,
            upstreamModelId: `upstream-${name}`,
            displayName: `Choice ${name}`,
            ...(name === 'b'
              ? { protocolCapabilities: { 'openai.chat': { parameterProfile: reasoningProfile } } }
              : {})
          }
        });
        expect(created.statusCode, created.body).toBe(201);
        catalogIds.push(created.json().data.id as string);
      }
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: '/api/v1/models/preference/update',
            headers,
            payload: { modelScope: 'personal', defaultModelId: 'choice-a' }
          })
        ).statusCode
      ).toBe(200);
      const canonicalModes = await api.app.inject({ url: '/api/v1/runtime-modes', headers });
      const legacyModes = await api.app.inject({ url: '/api/runtime/v1/runtime-modes', headers });
      expect(canonicalModes.statusCode).toBe(200);
      expect(legacyModes.json()).toEqual(canonicalModes.json());
      const availableModes = canonicalModes
        .json()
        .items.filter((item: { available: boolean }) => item.available);
      expect(availableModes).toHaveLength(1);
      expect(availableModes[0]).toMatchObject({
        packageKey: 'orchestrator.adaptive',
        legacyKey: 'adaptive'
      });
      expect(canonicalModes.json().defaultId).toBe(availableModes[0].id);
      expect((await api.app.inject({ url: '/api/v1/runtime-modes' })).statusCode).toBe(401);
      const foreign = await api.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'foreign-choice@example.test', password: 'foreign-choice-password-123' }
      });
      expect(foreign.statusCode).toBe(201);
      const foreignCookies = foreign.headers['set-cookie'];
      const foreignCookie = (
        Array.isArray(foreignCookies) ? foreignCookies[0] : foreignCookies
      )?.split(';')[0];
      if (!foreignCookie) throw new Error('foreign session missing');
      const forbidden = await api.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers: { cookie: foreignCookie },
        payload: {
          idempotencyKey: 'foreign-model-choice',
          prompt: 'Private model',
          modelPreference: 'choice-b'
        }
      });
      expect(forbidden.statusCode, forbidden.body).toBe(503);
      expect(forbidden.json().error.code).toBe('RUN_REFUSED');
      expect((await pool.query('SELECT 1 FROM agent_runs')).rowCount).toBe(0);
      expect(requests).toHaveLength(0);
      const nativeInput = {
        idempotencyKey: 'chosen-native-model',
        prompt: 'Native explicit selection',
        modelPreference: 'choice-b',
        modelParameters: { 'reasoning.effort': 'high' },
        modelParameterProfileRevision: 'profile-1'
      };
      const native = await api.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers,
        payload: nativeInput
      });
      expect(native.statusCode, native.body).toBe(202);
      const ledger = new PgRunStore(pool);
      await until(
        async () => (await ledger.getRun(native.json().run.runId))?.status === 'succeeded'
      );
      expect(requests.map((r) => r.model)).toEqual(['upstream-b']);
      expect(requests[0]).toMatchObject({ reasoning_effort: 'high', tier: 'premium' });
      for (const fields of [
        { modelParameters: { 'reasoning.effort': 'medium' } },
        { modelParameterProfileRevision: 'older' }
      ]) {
        const changed = await api.app.inject({
          method: 'POST',
          url: '/api/v1/runs',
          headers,
          payload: { ...nativeInput, ...fields }
        });
        expect(changed.statusCode, changed.body).toBe(409);
      }
      const invalidParameters = await api.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers,
        payload: {
          ...nativeInput,
          idempotencyKey: 'unknown-parameter',
          modelParameters: { 'unknown.control': true }
        }
      });
      expect(invalidParameters.statusCode, invalidParameters.body).toBe(400);
      expect((await pool.query('SELECT 1 FROM agent_runs')).rowCount).toBe(1);
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: '/api/v1/runs',
            headers,
            payload: { ...nativeInput, modelPreference: 'choice-a' }
          })
        ).statusCode
      ).toBe(409);
      expect(
        (
          await api.app.inject({
            method: 'POST',
            url: '/api/v1/runs',
            headers,
            payload: { ...nativeInput, model: { identifier: 'choice-a' } }
          })
        ).statusCode
      ).toBe(400);
      const collab = await api.app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers,
        payload: { kind: 'group', purpose: 'general', title: 'Model choices', ownerId: actor }
      });
      expect(collab.statusCode, collab.body).toBe(201);
      const collaborationId = collab.json().collaboration.collaborationId as string;
      const store = new PgCollaborationStore(pool);
      const outer = await api.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers,
        payload: {
          requestKey: 'chosen-outer-model',
          prompt: 'Outer explicit selection',
          modelPreference: 'choice-b'
        }
      });
      expect(outer.statusCode, outer.body).toBe(202);
      const outerRun = await store.getOuterRun(outer.json().run.runId);
      expect(outerRun?.model).toMatchObject({
        identifier: 'choice-b',
        expected: { modelCatalogId: catalogIds[1] }
      });
      await until(async () => (await ledger.getRun(outerRun!.innerRunId!))?.status === 'succeeded');

      const reopened = await api.app.inject({
        url: `/api/self/v1/collaboration-run?collaborationId=${collaborationId}&runId=${outerRun!.id}`,
        headers
      });
      expect(reopened.statusCode, reopened.body).toBe(200);
      expect(reopened.json().modelPreference).toBe('choice-b');
      expect(reopened.json().modelParameters).toEqual({ 'reasoning.effort': 'medium' });
      expect(reopened.json().modelParameterProfileRevision).toBe('profile-1');
      expect(requests[1]).toMatchObject({ reasoning_effort: 'medium', tier: 'standard' });
      const url = await api.app.listen({ host: '127.0.0.1', port: 0 });
      socket = new WebSocket(
        `${url.replace('http:', 'ws:')}/api/self/v1/collaboration-runtime-channel`,
        RUNTIME_PROTOCOL,
        { headers: { cookie, origin: url } }
      );
      await new Promise<void>((done, reject) => {
        socket!.once('open', done);
        socket!.once('error', reject);
      });
      const drafted = await send(socket, collaborationId, 'plan.draft', {
        requestKey: 'ws-model-plan',
        goal: 'WS selected model',
        modelPreference: 'choice-b',
        modelParameters: { 'reasoning.effort': 'high' },
        modelParameterProfileRevision: 'profile-1'
      });
      expect(drafted['kind'], JSON.stringify(drafted)).toBe('ack');
      const plan = (
        drafted['payload'] as { plan: { ref: unknown; content: Record<string, unknown> } }
      ).plan;
      expect(plan.content['modelSelection']).toMatchObject({
        identifier: 'choice-b',
        expected: { modelCatalogId: catalogIds[1] }
      });
      const confirmed = await send(socket, collaborationId, 'plan.confirm', { ref: plan.ref });
      expect(confirmed['kind'], JSON.stringify(confirmed)).toBe('ack');
      await until(
        async () =>
          requests.length === 3 &&
          (await pool.query("SELECT 1 FROM agent_runs WHERE status='succeeded'")).rowCount === 3
      );
      expect(requests.every((r) => r.model === 'upstream-b')).toBe(true);
      socket.close();
      await new Promise<void>((done) => socket!.once('close', () => done()));
      socket = undefined;
      await api.app.close();
      api = undefined;

      worker = await composeExecutionWorker({ context: new Context(), config });
      const principal = { subjectKind: 'user' as const, subjectId: actor, source: 'ws-session' };
      const scope = { tenantId, workspaceId: config.runtime.workspaceId };
      const service = new CollaborationService({
        store,
        runs: worker.service,
        runLedger: ledger,
        scope
      });
      const draft = await service.draftPlan({
        collaborationId,
        requestKey: 'worker-model-plan',
        goal: 'Persist before native admission',
        modelPreference: 'choice-b',
        modelParameters: { 'reasoning.effort': 'high' },
        modelParameterProfileRevision: 'profile-1',
        principal
      });
      if (draft.outcome !== 'drafted') throw new Error(JSON.stringify(draft));
      const ref = refOf(draft.plan);
      const changedProfile = structuredClone(reasoningProfile);
      changedProfile.controls[0]!.default = 'high';
      await pool.query('UPDATE models SET protocol_capabilities=$1 WHERE id=$2', [
        JSON.stringify({ 'openai.chat': { parameterProfile: changedProfile } }),
        catalogIds[1]
      ]);
      expect(await service.confirmPlan(collaborationId, ref, principal)).toMatchObject({
        outcome: 'rejected',
        reason: 'plan-model:model_route_drift'
      });
      expect(await store.listOuterRuns({ limit: 10 })).toHaveLength(2);
      await pool.query('UPDATE models SET protocol_capabilities=$1 WHERE id=$2', [
        JSON.stringify({ 'openai.chat': { parameterProfile: reasoningProfile } }),
        catalogIds[1]
      ]);
      await pool.query(
        "UPDATE model_routes SET upstream_model_id='changed' WHERE model_catalog_id=$1",
        [catalogIds[1]]
      );
      expect(await service.confirmPlan(collaborationId, ref, principal)).toMatchObject({
        outcome: 'rejected',
        reason: 'plan-model:model_route_drift'
      });
      expect(
        (await store.getEntryPlan(collaborationId, ref.planId, ref.planRevision))?.confirmedRunId
      ).toBeNull();
      expect(await store.listOuterRuns({ limit: 10 })).toHaveLength(2);
      await pool.query(
        "UPDATE model_routes SET upstream_model_id='upstream-b' WHERE model_catalog_id=$1",
        [catalogIds[1]]
      );
      await pool.query("UPDATE models SET status='disabled' WHERE id=$1", [catalogIds[1]]);
      expect(await service.confirmPlan(collaborationId, ref, principal)).toMatchObject({
        outcome: 'rejected'
      });
      expect(requests).toHaveLength(3);
      await pool.query("UPDATE models SET status='enabled' WHERE id=$1", [catalogIds[1]]);
      const admit = store.admitEntryPlan.bind(store);
      vi.spyOn(store, 'admitEntryPlan').mockImplementationOnce(async (input) => {
        await admit(input);
        throw new Error('lost admission acknowledgment');
      });
      await expect(service.confirmPlan(collaborationId, ref, principal)).rejects.toThrow(
        'lost admission acknowledgment'
      );
      const durable = await store.getEntryPlan(collaborationId, ref.planId, ref.planRevision);
      const interrupted = await store.getOuterRun(durable!.confirmedRunId!);
      expect(interrupted).toMatchObject({
        status: 'received',
        model: plan.content['modelSelection']
      });
      expect(interrupted?.innerRunId).toBeNull();
      await worker.close();
      worker = await composeExecutionWorker({ context: new Context(), config });
      const replacement = new CollaborationService({
        store: new PgCollaborationStore(pool),
        runs: worker.service,
        runLedger: ledger,
        scope
      });
      expect(await replacement.confirmPlan(collaborationId, ref, principal)).toMatchObject({
        outcome: 'confirmed',
        created: false
      });
      await replacement.reconcileAll();
      await worker.runOnce();
      await replacement.reconcileAll();
      expect((await store.getOuterRun(interrupted!.id))?.status).toBe('succeeded');
      expect(requests.map((r) => r.model)).toEqual(Array(4).fill('upstream-b'));
      expect(requests.map((r) => r.reasoning_effort)).toEqual(['high', 'medium', 'high', 'high']);
      expect(requests.map((r) => r.tier)).toEqual(['premium', 'standard', 'premium', 'premium']);
      expect(
        (await pool.query('SELECT 1 FROM usage_events WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(4);
      expect(
        (await pool.query('SELECT 1 FROM request_traces WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(4);
      // A changed choice in a waiting run must not write a message or change its binding.
      const pending = await replacement.submitRun({
        collaborationId,
        requestKey: 'waiting-model',
        prompt: 'Waiting',
        modelPreference: 'choice-b',
        principal
      });
      if (pending.outcome !== 'created') throw new Error('waiting run missing');
      await replacement.askInput(pending.run.id, 'Continue?');
      const beforeMessages = await store.listMessages(collaborationId, { limit: 100 });
      expect(
        await replacement.submitInput(pending.run.id, {
          authorId: actor,
          answer: 'change model',
          modelPreference: 'choice-a'
        })
      ).toEqual({ outcome: 'rejected', reason: 'model-selection-mismatch' });
      expect(
        await replacement.submitInput(pending.run.id, {
          authorId: actor,
          answer: 'change parameters',
          modelParameters: { 'reasoning.effort': 'high' }
        })
      ).toEqual({ outcome: 'rejected', reason: 'model-selection-mismatch' });
      expect(await store.listMessages(collaborationId, { limit: 100 })).toEqual(beforeMessages);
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
