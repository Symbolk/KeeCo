import { approvedOfficeAgent, installOffice } from './helpers/office-agent-fixture.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Context, type Fiber } from 'cordis';
import {
  CollaborationContextService,
  CollaborationService,
  PgCollaborationStore
} from '@keeco/collaboration';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { PgRunStore, type ExecutionPrincipal } from '@keeco/agent-runtime';
import {
  AccountIdentityService,
  AccountParticipationService,
  LoginThrottle
} from '@keeco/identity';
import { COLLABORATION_OFFICE_CAPABILITY, composeExecutionWorker } from '@keeco/execution-plane';
import { createOfficePlugin, type OfficeHost } from '@keeco/office';
import { buildApp } from '../apps/api/src/app.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const officePath = '/api/v1/plugins/deployment:keeco.office.office/tools';

describePg('personal and shared Document execution through production assemblies', () => {
  it('creates Office documents in API and worker, preserves editing, meters the selected scope and rechecks departure', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `person_document_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {});
    const directory = await mkdtemp(join(tmpdir(), 'keeco-person-document-'));
    const requests: Record<string, unknown>[] = [];
    const provider = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const parsed = JSON.parse(body) as {
        messages: { role: string }[];
        tools?: { function: { name: string } }[];
      };
      requests.push(parsed);
      const hasResult = parsed.messages.some((message) => message.role === 'tool');
      const tool =
        parsed.tools?.find((entry) => entry.function.name === COLLABORATION_OFFICE_CAPABILITY)
          ?.function.name ?? parsed.tools?.[0]?.function.name;
      const message = hasResult
        ? { role: 'assistant', content: 'Document created from the observed tool result.' }
        : {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'office-tool-call',
                type: 'function',
                function: {
                  name: tool,
                  arguments: JSON.stringify({
                    operation: 'create',
                    arguments: { title: 'Generated research', theme: 'business' }
                  })
                }
              }
            ]
          };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          id: 'protocol-fixture',
          object: 'chat.completion',
          model: 'fixture',
          choices: [{ index: 0, message, finish_reason: hasResult ? 'stop' : 'tool_calls' }],
          usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 }
        })
      );
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Provider socket missing');
    const providerPort = address.port;
    const config = configSchema.parse({
      database,
      logging: { level: 'silent' },
      artifacts: { directory },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    });
    let built: Awaited<ReturnType<typeof buildApp>> | undefined;
    let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
    const officeRoot = new Context();
    const officeFibers = new Set<Fiber>();
    let firstOfficeHost: OfficeHost | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      built = await buildApp(config);
      const app = built.app;
      const system = await app.inject({ url: '/api/v1/system' });
      expect(system.statusCode).toBe(200);
      expect(system.json().components).toContainEqual(
        expect.objectContaining({ id: 'office-cordis', state: 'active' })
      );
      async function register(name: string) {
        const response = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email: `${name}@example.test`, password: 'personal-password-123' }
        });
        expect(response.statusCode, response.body).toBe(201);
        const raw = response.headers['set-cookie'];
        const cookie = (Array.isArray(raw) ? raw[0]! : raw!).split(';')[0]!;
        const me = (await app.inject({ url: '/api/v1/me', headers: { cookie } })).json();
        return { cookie, id: me.id as string, tenantId: me.tenantId as string };
      }
      const person = await register('person');
      const colleague = await register('colleague');
      async function model(contextId: string, shared: boolean) {
        const headers = { cookie: person.cookie, 'x-keeco-context': contextId };
        const scope = shared ? 'platform' : 'own';
        const connection = await app.inject({
          method: 'POST',
          url: `/api/v1/model-providers?scope=${scope}`,
          headers,
          payload: {
            providerKey: 'office-model',
            name: 'Office model',
            baseUrl: `http://127.0.0.1:${providerPort}/v1`,
            apiKey: 'protocol-fixture-key'
          }
        });
        expect(connection.statusCode, connection.body).toBe(201);
        const created = await app.inject({
          method: 'POST',
          url: `/api/v1/models?scope=${scope}`,
          headers,
          payload: {
            providerId: connection.json().data.id,
            modelId: 'office-model',
            upstreamModelId: 'fixture',
            displayName: 'Office model'
          }
        });
        expect(created.statusCode, created.body).toBe(201);
        expect(
          (
            await app.inject({
              method: 'POST',
              url: '/api/v1/models/preference/update',
              headers,
              payload: {
                modelScope: shared ? 'tenant' : 'personal',
                defaultModelId: 'office-model'
              }
            })
          ).statusCode
        ).toBe(200);
      }
      await model(person.id, false);
      const collaboration = await app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers: { cookie: person.cookie },
        payload: { kind: 'group', purpose: 'general', title: 'Research', ownerId: person.id }
      });
      expect(collaboration.statusCode).toBe(201);
      const collaborationId = collaboration.json().collaboration.collaborationId as string;
      const native = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers: { cookie: person.cookie },
        payload: { requestKey: 'office-native', prompt: 'Create a document in this collaboration' }
      });
      expect(native.statusCode, native.body).toBe(202);
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                'SELECT count(*)::int AS count FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2',
                [person.tenantId, person.id]
              )
            ).rows[0].count,
          { timeout: 10000 }
        )
        .toBe(1);
      await expect
        .poll(
          async () =>
            (
              await pool.query<{ capability_id: string; status: string }>(
                `SELECT c.capability_id,c.status FROM agent_calls c
                 JOIN collaboration_runs r ON r.inner_run_id=c.run_id
                 WHERE r.collaboration_id=$1 AND r.request_key='office-native' AND c.kind='tool'`,
                [collaborationId]
              )
            ).rows[0]?.status,
          { timeout: 10000 }
        )
        .toBe('succeeded');
      const nativeRunId = (
        await pool.query<{ id: string }>(
          "SELECT id FROM collaboration_runs WHERE collaboration_id=$1 AND request_key='office-native'",
          [collaborationId]
        )
      ).rows[0]!.id;
      await expect
        .poll(
          async () =>
            (
              await pool.query<{ status: string }>(
                'SELECT status FROM collaboration_runs WHERE id=$1',
                [nativeRunId]
              )
            ).rows[0]?.status,
          { timeout: 10000 }
        )
        .toBe('succeeded');
      const projection = await app.inject({
        method: 'POST',
        url: '/api/v1/collaboration-resources/reconcile',
        headers: { cookie: person.cookie },
        payload: { collaborationId, runIds: [nativeRunId] }
      });
      expect(projection.statusCode, projection.body).toBe(200);
      const nativeResources = await app.inject({
        url: `/api/v1/collaboration-resources?collaborationId=${collaborationId}`,
        headers: { cookie: person.cookie }
      });
      expect(nativeResources.statusCode, nativeResources.body).toBe(200);
      expect(nativeResources.json().data).toContainEqual(
        expect.objectContaining({
          runId: nativeRunId,
          type: 'presentation',
          source: expect.objectContaining({
            kind: 'document',
            name: 'Generated research.pptx',
            version: 1
          })
        })
      );
      const nativeActivities = await app.inject({
        url: `/api/v1/collaboration-activities?collaborationId=${collaborationId}&runId=${nativeRunId}`,
        headers: { cookie: person.cookie }
      });
      expect(nativeActivities.statusCode, nativeActivities.body).toBe(200);
      const nativeCallIds = (
        await pool.query<{ id: string; kind: string }>(
          `SELECT c.id,c.kind FROM agent_calls c
           JOIN collaboration_runs r ON r.inner_run_id=c.run_id
           WHERE r.id=$1 AND c.kind IN ('model','tool')`,
          [nativeRunId]
        )
      ).rows;
      const modelCallId = nativeCallIds.find((call) => call.kind === 'model')?.id;
      const officeCallId = nativeCallIds.find((call) => call.kind === 'tool')?.id;
      expect(modelCallId).toBeDefined();
      expect(officeCallId).toBeDefined();
      const correlation = (
        await pool.query<{
          id: string;
          kind: string;
          task_id: string;
          generation: string;
          round: string;
        }>(
          `SELECT id,kind,task_id,generation,input->>'round' AS round
           FROM agent_calls WHERE id IN ($1,$2) ORDER BY kind`,
          [modelCallId, officeCallId]
        )
      ).rows;
      expect(correlation).toHaveLength(2);
      expect(correlation[1]?.task_id).toBe(correlation[0]?.task_id);
      expect(correlation[1]?.generation).toBe(correlation[0]?.generation);
      expect(Number(correlation[1]?.round)).toBe(Number(correlation[0]?.round) + 1);
      const officeActivity = nativeActivities
        .json()
        .activities.find(
          (item: { activity: { activityId: string } }) =>
            item.activity.activityId === `call:${officeCallId}`
        )?.activity;
      expect(officeActivity).toMatchObject({
        kind: 'tool',
        subject: COLLABORATION_OFFICE_CAPABILITY,
        operation: 'create'
      });
      const detailSections = officeActivity.details as {
        label: string;
        items: { label: string; text: string }[][];
      }[];
      expect(detailSections.map((section) => section.label)).toEqual(
        expect.arrayContaining(['触发模型调用', 'Document 回执', 'Cordis 插件作用域'])
      );
      expect(detailSections.find((section) => section.label === '触发模型调用')?.items[0]).toEqual(
        expect.arrayContaining([
          { label: '调用 ID', text: modelCallId },
          { label: '状态', text: 'succeeded' },
          { label: '尝试次数', text: '1' }
        ])
      );
      expect(JSON.stringify(officeActivity)).not.toContain('protocol-fixture-key');
      // The native Collaboration path has already succeeded before any Agent
      // publication or tenant Agent-plugin installation exists.
      await installOffice(pool, person.tenantId);
      const alpha = await approvedOfficeAgent(pool, person.tenantId, person.id, 'personal-alpha');
      const submitted = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers: { cookie: person.cookie },
        payload: {
          requestKey: 'office-api',
          prompt: 'Create a document',
          agents: [alpha.agentId]
        }
      });
      expect(submitted.statusCode).toBe(400);
      expect(submitted.json().error.code).toBe('PLUGIN_PLAN_REQUIRED');
      const docs = (
        await pool.query<{ document_id: string; content: Buffer }>(
          'SELECT document_id,content FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2',
          [person.tenantId, person.id]
        )
      ).rows;
      expect(docs).toHaveLength(1);
      expect(docs[0]!.content.subarray(0, 2).toString()).toBe('PK');
      const documentId = docs[0]!.document_id;
      const inspect = await app.inject({
        method: 'POST',
        url: `${officePath}/inspect`,
        headers: { cookie: person.cookie },
        payload: { input: { documentId } }
      });
      expect(inspect.statusCode, inspect.body).toBe(200);
      const slideId = inspect.json().result.inspect.slides[0].slideId;
      const edit = await app.inject({
        method: 'POST',
        url: `${officePath}/transact`,
        headers: { cookie: person.cookie, 'idempotency-key': 'human-edit' },
        payload: {
          input: {
            documentId,
            baseVersion: 1,
            baseDigest: inspect.json().digest,
            commands: [{ type: 'setNotes', slideId, text: 'Human continued editing' }]
          }
        }
      });
      expect(edit.statusCode, edit.body).toBe(200);
      expect(edit.json().version).toBe(2);
      const exported = await app.inject({
        method: 'POST',
        url: `${officePath}/export`,
        headers: { cookie: person.cookie, 'idempotency-key': 'human-export' },
        payload: { input: { documentId, baseVersion: 2, baseDigest: edit.json().digest } }
      });
      expect(exported.statusCode, exported.body).toBe(200);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM artifacts WHERE tenant_id=$1 AND created_by=$2 AND status='available'",
            [person.tenantId, person.id]
          )
        ).rowCount
      ).toBe(1);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `${officePath}/inspect`,
            headers: { cookie: colleague.cookie },
            payload: { input: { documentId } }
          })
        ).statusCode
      ).toBe(404);

      const team = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/team-spaces',
          headers: { cookie: person.cookie },
          payload: { name: 'Research team' }
        })
      ).json();
      const invitation = (
        await app.inject({
          method: 'POST',
          url: `/api/v1/team-spaces/${team.id}/invitations`,
          headers: { cookie: person.cookie },
          payload: {}
        })
      ).json();
      const joined = (
        await app.inject({
          method: 'POST',
          url: '/api/v1/team-spaces/invitations/accept',
          headers: { cookie: colleague.cookie },
          payload: { token: invitation.token }
        })
      ).json();
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/team-spaces/${team.id}/members/${joined.contextId}/role`,
            headers: { cookie: person.cookie },
            payload: { role: 'owner' }
          })
        ).statusCode
      ).toBe(200);
      await model(team.contextId, true);
      await installOffice(pool, team.id);
      const sharedAgent = await approvedOfficeAgent(pool, team.id, team.contextId, 'shared-office');
      await app.close();
      built = undefined;
      worker = await composeExecutionWorker({
        context: new Context(),
        config,
        mountOffice: async (options) => {
          const scope = officeRoot.isolate('office');
          const fiber = scope.plugin(createOfficePlugin(options));
          officeFibers.add(fiber);
          await fiber;
          firstOfficeHost ??= scope.office;
          return {
            host: scope.office,
            release: async () => {
              await fiber.dispose();
              officeFibers.delete(fiber);
            }
          };
        }
      });
      const ledger = new PgRunStore(pool);
      const principal = (tenantId: string, id: string): ExecutionPrincipal => ({
        tenantId,
        workspaceId: config.runtime.workspaceId,
        subject: { kind: 'user', id },
        source: 'http-session',
        delegatedBy: null
      });
      const submit = async (key: string, tenantId: string, id: string, agent: typeof alpha) => {
        const result = await worker!.service.submit(
          { idempotencyKey: key, prompt: 'Create a document' },
          { principal: principal(tenantId, id), agent }
        );
        expect(result.outcome, JSON.stringify(result)).toBe('created');
        if (result.outcome !== 'created') throw new Error('Run refused');
        return result.run.id;
      };
      const settle = async (runId: string) => {
        for (let i = 0; i < 8; i++) {
          await worker!.runOnce();
          const run = await ledger.getRun(runId);
          if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) return run;
        }
        throw new Error('Worker run did not settle');
      };
      const collaborationStore = new PgCollaborationStore(pool);
      const nativePreflight = await worker.service.prepareModelSelection(
        {
          idempotencyKey: 'office-worker-native-probe',
          prompt: 'Create an Office document from the independent worker',
          tools: [COLLABORATION_OFFICE_CAPABILITY]
        },
        { principal: principal(person.tenantId, person.id) }
      );
      expect(nativePreflight.outcome, JSON.stringify(nativePreflight)).toBe('resolved');
      const workerCollaboration = new CollaborationService({
        store: collaborationStore,
        runs: worker.service,
        runLedger: ledger,
        scope: { tenantId: person.tenantId, workspaceId: config.runtime.workspaceId },
        context: new CollaborationContextService(collaborationStore),
        nativeTools: [COLLABORATION_OFFICE_CAPABILITY]
      });
      const workerNative = await workerCollaboration.submitRun({
        collaborationId,
        requestKey: 'office-worker-native',
        prompt: 'Create an Office document from the independent worker',
        principal: { subjectKind: 'user', subjectId: person.id, source: 'http-session' }
      });
      expect(workerNative.outcome, JSON.stringify(workerNative)).toBe('created');
      if (workerNative.outcome !== 'created' || !workerNative.run.innerRunId)
        throw new Error(
          `Worker-native Collaboration was not admitted: ${JSON.stringify(workerNative)}`
        );
      expect((await settle(workerNative.run.innerRunId)).status).toBe('succeeded');
      expect((await workerCollaboration.reconcile(workerNative.run.id))?.status).toBe('succeeded');
      expect(
        (
          await pool.query(
            `SELECT 1 FROM agent_calls c JOIN collaboration_runs r ON r.inner_run_id=c.run_id
             WHERE r.id=$1 AND c.capability_id=$2 AND c.status='succeeded'`,
            [workerNative.run.id, COLLABORATION_OFFICE_CAPABILITY]
          )
        ).rowCount
      ).toBe(1);
      const sharedRun = await submit('shared-worker', team.id, team.contextId, sharedAgent);
      expect((await settle(sharedRun)).status).toBe('succeeded');
      expect(
        (
          await pool.query(
            'SELECT 1 FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2',
            [team.id, team.contextId]
          )
        ).rowCount
      ).toBe(1);
      const pending = await submit('departed-worker', team.id, team.contextId, sharedAgent);
      const accounts = new AccountIdentityService(pool, {
        sessionTtlMs: 3600000,
        rememberMeTtlMs: 3600000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60000 })
      });
      const authentication = (await accounts.resolve(
        person.cookie.slice(person.cookie.indexOf('=') + 1)
      ))!.authentication;
      await new AccountParticipationService(pool).leave(authentication, team.contextId);
      const callsBeforeDeparture = requests.length;
      expect((await settle(pending)).status).toBe('failed');
      expect(requests).toHaveLength(callsBeforeDeparture);
      const personalRun = await submit(
        'personal-after-departure',
        person.tenantId,
        person.id,
        alpha
      );
      expect((await settle(personalRun)).status).toBe('succeeded');
      expect(
        (
          await pool.query('SELECT count(*)::int AS count FROM usage_events WHERE tenant_id=$1', [
            person.tenantId
          ])
        ).rows[0].count
      ).toBe(6);
      expect(
        (
          await pool.query('SELECT count(*)::int AS count FROM usage_events WHERE tenant_id=$1', [
            team.id
          ])
        ).rows[0].count
      ).toBe(2);
      expect(
        (
          await pool.query('SELECT count(*)::int AS count FROM request_traces WHERE tenant_id=$1', [
            team.id
          ])
        ).rows[0].count
      ).toBe(2);
      expect(
        (
          await pool.query(
            'SELECT version FROM document_revisions WHERE tenant_id=$1 AND document_id=$2 ORDER BY version',
            [person.tenantId, documentId]
          )
        ).rows.map((row) => Number(row.version))
      ).toEqual([1, 2]);
      await worker.close();
      expect(firstOfficeHost?.released).toBe(true);
      expect(officeFibers.size).toBe(0);
      worker = undefined;
      const noOffice = await composeExecutionWorker({
        context: new Context(),
        config: configSchema.parse({ ...config, artifacts: null })
      });
      try {
        const refused = await noOffice.service.submit(
          { idempotencyKey: 'no-office-plane', prompt: 'Create' },
          { principal: principal(person.tenantId, person.id), agent: alpha }
        );
        expect(refused).toMatchObject({ outcome: 'refused', reason: 'unknown_capability' });
      } finally {
        await noOffice.close();
      }
    } finally {
      await worker?.close();
      await Promise.allSettled([...officeFibers].map((fiber) => fiber.dispose()));
      await built?.app.close();
      await new Promise<void>((done, reject) =>
        provider.close((error) => (error ? reject(error) : done()))
      );
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pool.end();
      await rm(directory, { recursive: true, force: true });
    }
  }, 30000);
});
