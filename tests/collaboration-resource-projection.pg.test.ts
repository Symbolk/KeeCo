import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Context, type Fiber } from '@keeco/cordis';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { PgRunStore } from '@keeco/agent-runtime';
import {
  CollaborationResourceService,
  CollaborationService,
  PgCollaborationStore,
  type CollaborationResource
} from '@keeco/collaboration';
import {
  COLLABORATION_OFFICE_CAPABILITY,
  DocumentResourceSources,
  PgCollaborationResources,
  PgCollaborationResourceProjection,
  composeExecutionWorker
} from '@keeco/execution-plane';
import { PgDocumentStore } from '@keeco/document';
import { createOfficePlugin, isMutation, type Operation } from '@keeco/office';
import { buildApp } from '../apps/api/src/app.js';
import { installOffice } from './helpers/office-agent-fixture.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const officePath = '/api/v1/plugins/deployment:keeco.office.office/tools';

/**
 * The shape of a historical native Office receipt (US14 seed fixture, A9):
 * the transitional outer lane can no longer execute Office (its live calls
 * are refused by the sealed-lane fence), so the receipts this read model
 * folds are seeded onto the lane's REAL inner runs — grounded in document,
 * proposal and artifact facts produced for real through the human Office
 * face. The LIVE Office chain is proven end-to-end through the unified
 * Session by person-document-execution.pg.
 */
interface SeededReceipt {
  operation: Operation;
  arguments: Record<string, unknown>;
  documentId: string;
  version: number;
  digest: string;
  format: string;
  sourceName?: string;
  extra?: Record<string, unknown>;
}

describePg('resource projection repair over seeded historical Office receipts', () => {
  it('recovers terminal projection after restart, preserves human metadata and refuses forged authority', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `resource_projection_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {});
    const directory = await mkdtemp(join(tmpdir(), 'keeco-resource-projection-'));
    let operation = {
      operation: 'create',
      arguments: { title: 'Native resource', theme: 'business' } as Record<string, unknown>
    };
    let modelRequests = 0;
    const provider = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const input = JSON.parse(body) as {
        messages: { role: string }[];
        tools?: { function: { name: string } }[];
      };
      modelRequests++;
      const complete = input.messages.some((message) => message.role === 'tool');
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          id: 'resource-projection-fixture',
          object: 'chat.completion',
          model: 'fixture',
          choices: [
            {
              index: 0,
              message: complete
                ? { role: 'assistant', content: 'Verified Office operation finished.' }
                : {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'office-call',
                        type: 'function',
                        function: {
                          name:
                            input.tools?.find(
                              (tool) => tool.function.name === COLLABORATION_OFFICE_CAPABILITY
                            )?.function.name ?? input.tools?.[0]?.function.name,
                          arguments: JSON.stringify(operation)
                        }
                      }
                    ]
                  },
              finish_reason: complete ? 'stop' : 'tool_calls'
            }
          ],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
        })
      );
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Provider missing');
    const config = configSchema.parse({
      database,
      logging: { level: 'silent' },
      artifacts: { directory },
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' },
      // A short lease keeps the app's run-dispatch tick lively; the projection
      // repair itself is driven directly (B9: no automatic drain remains).
      runtime: { leaseTtlMs: 10_000 }
    });
    let built: Awaited<ReturnType<typeof buildApp>> | undefined;
    let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
    const officeRoot = new Context();
    const officeFibers = new Set<Fiber>();
    try {
      await migrate(pool, resolve('migrations'), schema);
      built = await buildApp(config);
      const register = async (email: string) => {
        const response = await built!.app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload: { email, password: 'projection-password-123' }
        });
        expect(response.statusCode, response.body).toBe(201);
        const raw = response.headers['set-cookie'];
        const headers = { cookie: (Array.isArray(raw) ? raw[0]! : raw!).split(';')[0]! };
        const me = (await built!.app.inject({ url: '/api/v1/me', headers })).json();
        return { headers, userId: me.id as string, tenantId: me.tenantId as string };
      };
      const owner = await register('resource-projection@example.test');
      const foreign = await register('foreign-projection@example.test');
      const connection = await built.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers: owner.headers,
        payload: {
          providerKey: 'projection',
          name: 'Projection',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: 'local-protocol-fixture'
        }
      });
      expect(connection.statusCode, connection.body).toBe(201);
      const model = await built.app.inject({
        method: 'POST',
        url: '/api/v1/models?scope=own',
        headers: owner.headers,
        payload: {
          providerId: connection.json().data.id,
          modelId: 'projection',
          upstreamModelId: 'fixture',
          displayName: 'Projection'
        }
      });
      expect(model.statusCode, model.body).toBe(201);
      await installOffice(pool, owner.tenantId);
      // US11 slice (b): the legacy WS is now the session-backed translator and
      // refuses writes on seeded historical rows, so this suite seeds its row
      // directly on the transitional store and drives the outer runs through
      // the WORKER LANE (an execution worker over the same shared ledger as
      // the API). The app stays open for its REST assertions and its
      // projection-drain tick; both processes converge on the same ledger.
      const cid = `colb_proj_${randomBytes(6).toString('hex')}`;
      const collaborationStore = new PgCollaborationStore(pool);
      await collaborationStore.createCollaboration({
        collaborationId: cid,
        kind: 'group',
        purpose: 'general',
        title: 'Resources',
        ownerId: owner.userId,
        tenantId: owner.tenantId,
        workspaceId: 'default',
        now: new Date()
      });
      worker = await composeExecutionWorker({
        context: new Context(),
        config,
        mountOffice: async (options) => {
          const scope = officeRoot.isolate('office');
          const fiber = scope.plugin(createOfficePlugin(options));
          officeFibers.add(fiber);
          await fiber;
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
      const outerLane = new CollaborationService({
        store: collaborationStore,
        runs: worker.service,
        runLedger: ledger,
        scope: { tenantId: owner.tenantId, workspaceId: 'default' },
        // US11 slice (c): no context capture — the worker no longer mounts a
        // collaboration context reader, so the lane's LIVE office calls are
        // refused by the sealed-lane fence (asserted below at the proposal
        // run). The lane still seals real inner Runs with the Office
        // capability in their binding — exactly the authority the seeded
        // historical receipts are folded against.
        nativeTools: [COLLABORATION_OFFICE_CAPABILITY]
      });
      // US14 seed fixture (A9): with slice (c) no production writer can mint
      // the native Office receipts this historical read model folds, so each
      // receipt is SEEDED onto the lane's real inner Run in the frozen
      // historical shape — capability version read from the run's own sealed
      // binding, correlation facts from its real model call, and document /
      // proposal / artifact facts produced for real through the human Office
      // face. The machinery under test (trigger enqueue, restart drain,
      // metadata preservation, repair fencing, forged-authority refusal) is
      // all production code operating on these rows.
      const seedReceipt = async (innerRunId: string, receipt: SeededReceipt) => {
        const sealed = await pool.query<{ capability_version: string }>(
          `SELECT t.value->>'capabilityVersion' AS capability_version
           FROM agent_runs r, LATERAL jsonb_array_elements(r.binding->'tools') t(value)
           WHERE r.id=$1 AND t.value->>'capability'=$2`,
          [innerRunId, COLLABORATION_OFFICE_CAPABILITY]
        );
        const [sealedRow] = sealed.rows;
        if (!sealedRow || sealed.rows.length !== 1)
          throw new Error('Office capability missing from the sealed binding');
        await pool.query(
          `INSERT INTO agent_calls (id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,result,created_at,updated_at)
           SELECT $2,run_id,task_id,'tool','succeeded',$3,$4,jsonb_build_object('operation',$5::text,'arguments',$6::jsonb),$2,generation,1,$7,$8::jsonb,now(),now()
           FROM agent_calls WHERE run_id=$1 AND kind='model' LIMIT 1`,
          [
            innerRunId,
            `seed:${receipt.operation}:${innerRunId.slice(-8)}`,
            COLLABORATION_OFFICE_CAPABILITY,
            sealedRow.capability_version,
            receipt.operation,
            JSON.stringify(receipt.arguments),
            isMutation(receipt.operation) ? 'idempotent' : 'none',
            JSON.stringify({
              documentId: receipt.documentId,
              version: receipt.version,
              digest: receipt.digest,
              format: receipt.format,
              ...(receipt.sourceName ? { sourceName: receipt.sourceName } : {}),
              ...(receipt.extra ?? {})
            })
          ]
        );
      };
      const listUrl = `/api/v1/collaboration-resources?collaborationId=${cid}&kind=artifact`;
      const resources = async () => {
        const response = await built!.app.inject({ url: listUrl, headers: owner.headers });
        expect(response.statusCode, response.body).toBe(200);
        return response.json().data as CollaborationResource[];
      };
      const start = async (requestKey: string, receipt: SeededReceipt) => {
        const submitted = await outerLane.submitRun({
          collaborationId: cid,
          requestKey,
          prompt: 'Perform the requested Office operation',
          modelPreference: 'projection',
          principal: { subjectKind: 'user', subjectId: owner.userId, source: 'http-session' }
        });
        if (submitted.outcome !== 'created' || !submitted.run.innerRunId)
          throw new Error(`Projection run refused: ${JSON.stringify(submitted)}`);
        const innerId = submitted.run.innerRunId;
        // Either this worker or the app's pump may hold the dispatch lease;
        // the loop converges on the ledger truth either way.
        const deadline = Date.now() + 15_000;
        for (;;) {
          await worker!.runOnce();
          const inner = await ledger.getRun(innerId);
          if (inner && ['succeeded', 'failed', 'canceled'].includes(inner.status)) break;
          if (Date.now() >= deadline) throw new Error(`Run ${innerId} did not settle`);
          await new Promise((sleep) => setTimeout(sleep, 50));
        }
        // Seed the frozen historical receipt BEFORE the outer row reaches its
        // terminal transition, so the enqueue trigger observes run and receipt
        // atomically — no drain can pass between them.
        await seedReceipt(innerId, receipt);
        expect((await outerLane.reconcile(submitted.run.id))?.status).toBe('succeeded');
        return submitted.run.id;
      };
      const terminal = async (runId: string) => {
        await expect
          .poll(
            async () =>
              (await pool.query('SELECT status FROM collaboration_runs WHERE id=$1', [runId]))
                .rows[0]?.status,
            { timeout: 15000, interval: 50 }
          )
          .toBe('succeeded');
      };
      const reconcile = (runIds: string[], headers = owner.headers, prefix = '/api/v1') =>
        built!.app.inject({
          method: 'POST',
          url: `${prefix}/collaboration-resources/reconcile`,
          headers,
          payload: { collaborationId: cid, runIds }
        });
      // The document facts are REAL: the human Office face creates the
      // presentation the seeded create receipt will reference.
      const humanDoc = await built.app.inject({
        method: 'POST',
        url: `${officePath}/create`,
        headers: { ...owner.headers, 'idempotency-key': 'human-native-resource' },
        payload: { input: { title: 'Native resource', theme: 'business' } }
      });
      expect(humanDoc.statusCode, humanDoc.body).toBe(200);
      const documentId = humanDoc.json().documentId as string;
      const documentFormat = humanDoc.json().format as string;
      // Durable terminal state survives a catalog failure; the drain machinery
      // retries its repair work. US11 slice (c) removed the app's reconcileAll
      // pump (B9) — no process drains projection jobs automatically anymore;
      // repair runs through this production drain and the reconcile route.
      // The job row itself — failures/backoff — is the durable fact the
      // restart below must preserve.
      await pool.query(`CREATE FUNCTION reject_projection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected projection fault'; END; $$;
        CREATE TRIGGER reject_projection BEFORE INSERT ON collaboration_resources FOR EACH ROW EXECUTE FUNCTION reject_projection()`);
      // Identity is explicit here; HTTP session and membership checks are
      // exercised separately by the reconcile route assertions below.
      const resourceService = new CollaborationResourceService(
        new PgCollaborationResources(pool),
        new DocumentResourceSources(new PgDocumentStore(pool), null)
      );
      let subjectActive = true;
      const projection = new PgCollaborationResourceProjection(
        pool,
        resourceService,
        async (actor) =>
          subjectActive && actor.tenantId === owner.tenantId && actor.userId === owner.userId
      );
      const firstRun = await start('create-native', {
        operation: 'create',
        arguments: { title: 'Native resource', theme: 'business' },
        documentId,
        version: humanDoc.json().version as number,
        digest: humanDoc.json().digest as string,
        format: documentFormat,
        ...(humanDoc.json().name ? { sourceName: humanDoc.json().name as string } : {})
      });
      await terminal(firstRun);
      expect(await resources()).toEqual([]);
      // The faulted fold is recorded durably: the drain attempts the catalog
      // write, the injected trigger faults it, and the failure lands on the
      // job row with backoff — without replaying the model or the tool.
      await projection.drain(64);
      expect(
        Number(
          (
            await pool.query(
              'SELECT failures FROM collaboration_resource_projection_jobs WHERE run_id=$1',
              [firstRun]
            )
          ).rows[0]?.failures ?? 0
        )
      ).toBe(1);
      expect(modelRequests).toBe(2);
      await built.app.close();
      built = undefined;
      await pool.query('DROP TRIGGER reject_projection ON collaboration_resources');
      await pool.query('UPDATE collaboration_resource_projection_jobs SET available_at=now()');
      built = await buildApp(config);
      // The restarted process no longer auto-drains (B9); the durable job row
      // survived the restart and the same production drain completes it.
      await projection.drain(64);
      expect((await resources()).length).toBe(1);
      const first = (await resources())[0]!;
      expect(first).toMatchObject({
        sourceOwnerId: owner.userId,
        runId: firstRun,
        revision: 1,
        type: 'presentation',
        status: 'in_progress',
        source: { kind: 'document', version: 1 }
      });
      expect(first.activityId).toMatch(/^call:/);
      expect(modelRequests).toBe(2); // Repair did not replay the model or Office tool.
      expect(
        (await pool.query('SELECT count(*) FROM collaboration_resource_projection_jobs')).rows[0]
          .count
      ).toBe('0');
      for (const prefix of ['/api/v1', '/api/self/v1']) {
        const response = await reconcile([firstRun, firstRun], owner.headers, prefix);
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json()).toEqual({ reconciled: true });
      }
      expect((await reconcile([firstRun], foreign.headers)).statusCode).toBe(403);
      expect((await reconcile(['missing-run'])).statusCode).toBe(403);
      expect((await reconcile([])).statusCode).toBe(400);
      const save = async (
        resource: CollaborationResource,
        patch: Record<string, unknown>,
        requestId: string
      ) => {
        const response = await built!.app.inject({
          method: 'POST',
          url: '/api/v1/collaboration-resources',
          headers: owner.headers,
          payload: { ...resource, ...patch, requestId, expectedRevision: resource.revision }
        });
        expect(response.statusCode, response.body).toBe(200);
        return response.json() as CollaborationResource;
      };
      const archived = await save(
        first,
        {
          title: 'Human title',
          tags: ['keep'],
          folderPath: 'Reviewed',
          summary: 'Human summary',
          status: 'archived'
        },
        'archive'
      );
      const inspect = await built.app.inject({
        method: 'POST',
        url: `${officePath}/inspect`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(inspect.statusCode, inspect.body).toBe(200);
      const slideId = inspect.json().result.inspect.slides[0].slideId;
      const edited = await built.app.inject({
        method: 'POST',
        url: `${officePath}/transact`,
        headers: { ...owner.headers, 'idempotency-key': 'human-resource-edit' },
        payload: {
          input: {
            documentId: first.source.id,
            baseVersion: 1,
            baseDigest: inspect.json().digest,
            commands: [{ type: 'setNotes', slideId, text: 'New resource revision' }]
          }
        }
      });
      expect(edited.statusCode, edited.body).toBe(200);
      operation = { operation: 'inspect', arguments: { documentId: first.source.id } };
      const secondRun = await start('inspect-updated', {
        operation: 'inspect',
        arguments: { documentId: first.source.id },
        documentId: first.source.id,
        version: 2,
        digest: edited.json().digest as string,
        format: documentFormat
      });
      await terminal(secondRun);
      expect((await reconcile([secondRun])).statusCode).toBe(200);
      expect((await resources())[0]).toEqual(archived);
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM collaboration_resource_commands WHERE command_kind='automatic' AND request_id=$1",
            [`${first.id}:2`]
          )
        ).rows[0].count
      ).toBe('0');
      const unarchived = await save(archived, { status: 'reviewing' }, 'unarchive');
      // Concurrent repair replicas must append only one source revision.
      const repairs = await Promise.all(Array.from({ length: 4 }, () => reconcile([secondRun])));
      for (const response of repairs) expect(response.statusCode, response.body).toBe(200);
      const advanced = (await resources())[0]!;
      expect(advanced).toMatchObject({
        revision: unarchived.revision + 1,
        title: 'Human title',
        summary: 'Human summary',
        folderPath: 'Reviewed',
        tags: ['keep'],
        status: 'reviewing',
        source: { version: 2 },
        runId: secondRun
      });
      // Manual and automatic receipts have independent namespaces, even for an identical key.
      const renamed = await save(advanced, { title: 'Final human title' }, `${first.id}:2`);
      expect((await reconcile([secondRun])).statusCode).toBe(200);
      expect((await resources())[0]).toEqual(renamed);
      // The export artifact is REAL: the human Office face performs the
      // export the seeded receipt attributes to the historical run.
      const exported = await built.app.inject({
        method: 'POST',
        url: `${officePath}/export`,
        headers: { ...owner.headers, 'idempotency-key': 'human-resource-export' },
        payload: {
          input: { documentId: first.source.id, baseVersion: 2, baseDigest: edited.json().digest }
        }
      });
      expect(exported.statusCode, exported.body).toBe(200);
      operation = {
        operation: 'export',
        arguments: { documentId: first.source.id, baseVersion: 2, baseDigest: edited.json().digest }
      };
      const exportRun = await start('export-updated', {
        operation: 'export',
        arguments: {
          documentId: first.source.id,
          baseVersion: 2,
          baseDigest: edited.json().digest as string
        },
        documentId: first.source.id,
        version: 2,
        digest: exported.json().digest as string,
        format: documentFormat
      });
      await terminal(exportRun);
      expect((await reconcile([exportRun])).statusCode).toBe(200);
      // Exercise repair fencing directly against the same real source/catalog
      // stores. With the app closed, deliberately race job versions and
      // revoke the test subject around this direct drain.
      await built.app.close();
      built = undefined;
      const enqueue = (runId: string) =>
        pool.query(
          'UPDATE collaboration_runs SET version=version+1 WHERE id=$1 RETURNING version',
          [runId]
        );
      const queuedVersion = Number((await enqueue(exportRun)).rows[0].version);
      const ingest = resourceService.ingest.bind(resourceService);
      const race = vi
        .spyOn(resourceService, 'ingest')
        .mockImplementationOnce(async (actor, input) => {
          const saved = await ingest(actor, input);
          await enqueue(exportRun);
          return saved;
        });
      await projection.refresh(exportRun);
      race.mockRestore();
      expect(
        Number(
          (
            await pool.query(
              'SELECT run_version FROM collaboration_resource_projection_jobs WHERE run_id=$1',
              [exportRun]
            )
          ).rows[0].run_version
        )
      ).toBe(queuedVersion + 1);
      subjectActive = false;
      await expect(projection.refresh(exportRun)).rejects.toMatchObject({
        code: 'collaboration_access_denied'
      });
      expect(
        (
          await pool.query(
            'SELECT failures FROM collaboration_resource_projection_jobs WHERE run_id=$1',
            [exportRun]
          )
        ).rows[0].failures
      ).toBe('1');
      subjectActive = true;
      await pool.query('UPDATE collaboration_resource_projection_jobs SET available_at=now()');
      await projection.drain(64);
      expect(
        (await pool.query('SELECT count(*) FROM collaboration_resource_projection_jobs')).rows[0]
          .count
      ).toBe('0');
      // One corrupt native receipt remains retryable without starving a healthy job.
      const firstNative = (
        await pool.query('SELECT inner_run_id FROM collaboration_runs WHERE id=$1', [firstRun])
      ).rows[0].inner_run_id as string;
      const originalCapability = (
        await pool.query(
          "UPDATE agent_calls SET capability_version='unavailable' WHERE run_id=$1 AND kind='tool' AND status='succeeded' AND capability_id=$2 RETURNING id",
          [firstNative, COLLABORATION_OFFICE_CAPABILITY]
        )
      ).rows[0].id as string;
      await enqueue(firstRun);
      await enqueue(exportRun);
      await projection.drain(64);
      expect(
        (await pool.query('SELECT run_id,failures FROM collaboration_resource_projection_jobs'))
          .rows
      ).toEqual([{ run_id: firstRun, failures: '1' }]);
      await pool.query(
        `UPDATE agent_calls c SET capability_version=t.value->>'capabilityVersion'
         FROM agent_runs r,LATERAL jsonb_array_elements(r.binding->'tools') t(value)
         WHERE c.id=$1 AND r.id=c.run_id AND t.value->>'capability'=c.capability_id`,
        [originalCapability]
      );
      await pool.query('UPDATE collaboration_resource_projection_jobs SET available_at=now()');
      await projection.drain(64);
      expect(
        (await pool.query('SELECT count(*) FROM collaboration_resource_projection_jobs')).rows[0]
          .count
      ).toBe('0');
      expect(modelRequests).toBe(6);
      built = await buildApp(config);
      expect((await resources()).length).toBe(1);
      expect(
        (
          await pool.query(
            "SELECT count(*) FROM artifacts WHERE tenant_id=$1 AND status='available'",
            [owner.tenantId]
          )
        ).rows[0].count
      ).toBe('1');
      expect(modelRequests).toBe(6);
      // A valid-looking document result from a different tool never becomes a resource.
      const otherDoc = await built.app.inject({
        method: 'POST',
        url: `${officePath}/create`,
        headers: { ...owner.headers, 'idempotency-key': 'human-only-document' },
        payload: { input: { title: 'Never automatically shared', theme: 'business' } }
      });
      expect(otherDoc.statusCode, otherDoc.body).toBe(200);
      const nativeId = (
        await pool.query('SELECT inner_run_id FROM collaboration_runs WHERE id=$1', [exportRun])
      ).rows[0].inner_run_id as string;
      await pool.query(
        `INSERT INTO agent_calls (id,run_id,task_id,kind,status,capability_id,capability_version,input,idempotency_key,generation,attempt_count,side_effect,result,created_at,updated_at)
        SELECT 'untrusted-source',run_id,task_id,'tool','succeeded','plugin.other',capability_version,input,'untrusted-source',generation,1,'none',$2::jsonb,now(),now() FROM agent_calls WHERE run_id=$1 AND kind='tool' LIMIT 1`,
        [
          nativeId,
          JSON.stringify({
            documentId: otherDoc.json().documentId,
            version: otherDoc.json().version,
            digest: otherDoc.json().digest,
            format: 'pptx',
            sourceName: 'private.pptx'
          })
        ]
      );
      expect((await reconcile([exportRun])).statusCode).toBe(200);
      expect((await resources()).length).toBe(1);
      await pool.query(
        `UPDATE agent_calls SET capability_id='${COLLABORATION_OFFICE_CAPABILITY}',capability_version='forged-version' WHERE id='untrusted-source'`
      );
      const invalid = await reconcile([exportRun]);
      expect(invalid.statusCode, invalid.body).toBe(503);
      expect((await resources()).length).toBe(1);
      await pool.query("DELETE FROM agent_calls WHERE id='untrusted-source'");
      // A missing linked native Run is an authority failure, not a successful empty fold.
      const originalInner = nativeId;
      await pool.query("UPDATE collaboration_runs SET inner_run_id='missing-native' WHERE id=$1", [
        exportRun
      ]);
      expect((await reconcile([exportRun])).statusCode).toBe(503);
      await pool.query('UPDATE collaboration_runs SET inner_run_id=$2 WHERE id=$1', [
        exportRun,
        originalInner
      ]);
      expect((await reconcile([exportRun])).statusCode).toBe(200);
      expect(modelRequests).toBe(6);
      // Replaying receipts still checks the current collaboration writer, even for the owner.
      await pool.query(
        "UPDATE collaboration_participants SET role='observer' WHERE collaboration_id=$1 AND principal_id=$2",
        [cid, owner.userId]
      );
      expect((await reconcile([exportRun])).statusCode).toBe(403);
      await pool.query(
        "UPDATE collaboration_participants SET role='owner',status='removed' WHERE collaboration_id=$1 AND principal_id=$2",
        [cid, owner.userId]
      );
      expect((await reconcile([exportRun])).statusCode).toBe(403);
      await pool.query(
        "UPDATE collaboration_participants SET status='active' WHERE collaboration_id=$1 AND principal_id=$2",
        [cid, owner.userId]
      );
      expect((await reconcile([exportRun])).statusCode).toBe(200);
      // A model-origin Office proposal is visible for human review in the real
      // collaboration, but it cannot alter the Document revision on its own.
      const beforeProposal = await built.app.inject({
        method: 'POST',
        url: `${officePath}/inspect`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(beforeProposal.statusCode, beforeProposal.body).toBe(200);
      expect(beforeProposal.json().version).toBe(2);
      // The proposal is REAL: the human face mints the pending proposal the
      // seeded model-origin receipt references.
      const proposed = await built.app.inject({
        method: 'POST',
        url: `${officePath}/propose`,
        headers: { ...owner.headers, 'idempotency-key': 'human-collaboration-proposal' },
        payload: {
          input: {
            documentId: first.source.id,
            baseVersion: 2,
            baseDigest: beforeProposal.json().digest,
            commands: [{ type: 'setNotes', slideId, text: 'Collaboration reviewed note' }]
          }
        }
      });
      expect(proposed.statusCode, proposed.body).toBe(200);
      const earlyList = await built.app.inject({
        method: 'POST',
        url: `${officePath}/listproposals`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(earlyList.statusCode, earlyList.body).toBe(200);
      const earlyPending = earlyList
        .json()
        .proposals.find((value: { status: string }) => value.status === 'pending') as
        { proposalId: string; proposalDigest: string } | undefined;
      expect(earlyPending).toBeDefined();
      operation = {
        operation: 'propose',
        arguments: {
          documentId: first.source.id,
          baseVersion: 2,
          baseDigest: beforeProposal.json().digest,
          commands: [{ type: 'setNotes', slideId, text: 'Collaboration reviewed note' }]
        }
      };
      const proposalRun = await start('collaborative-office-proposal', {
        operation: 'propose',
        arguments: {
          documentId: first.source.id,
          baseVersion: 2,
          baseDigest: beforeProposal.json().digest as string,
          commands: [{ type: 'setNotes', slideId, text: 'Collaboration reviewed note' }]
        },
        documentId: first.source.id,
        version: 2,
        digest: beforeProposal.json().digest as string,
        format: documentFormat,
        extra: {
          proposalId: earlyPending!.proposalId,
          proposalDigest: earlyPending!.proposalDigest,
          status: 'pending'
        }
      });
      await terminal(proposalRun);
      const proposalCalls = await pool.query(
        `SELECT c.status,c.input,c.error FROM agent_calls c
         JOIN collaboration_runs r ON r.inner_run_id=c.run_id
         WHERE r.id=$1 AND c.kind='tool'`,
        [proposalRun]
      );
      // Two honest facts: the transitional lane's LIVE attempt is refused by
      // the sealed-lane fence (B10), and the seeded historical receipt carries
      // the proposal shape the read model folds.
      expect(proposalCalls.rows).toHaveLength(2);
      const seededProposal = proposalCalls.rows.find((row) => row.status === 'succeeded');
      expect(seededProposal).toMatchObject({
        input: {
          operation: 'propose',
          arguments: { documentId: first.source.id, baseVersion: 2 }
        }
      });
      const fenced = proposalCalls.rows.find((row) => row.status === 'failed');
      expect(JSON.stringify(fenced?.error)).toContain('office_session_access_denied');
      expect(modelRequests).toBe(8);
      const unchanged = await built.app.inject({
        method: 'POST',
        url: `${officePath}/inspect`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(unchanged.statusCode, unchanged.body).toBe(200);
      expect(unchanged.json().version).toBe(2);
      expect(unchanged.json().digest).toBe(beforeProposal.json().digest);
      const listed = await built.app.inject({
        method: 'POST',
        url: `${officePath}/listproposals`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(listed.statusCode, listed.body).toBe(200);
      const pending = listed
        .json()
        .proposals.find((value: { status: string }) => value.status === 'pending') as
        { proposalId: string; proposalDigest: string } | undefined;
      expect(pending).toBeDefined();
      const approved = await built.app.inject({
        method: 'POST',
        url: `${officePath}/confirm`,
        headers: { ...owner.headers, 'idempotency-key': 'human-collaboration-approval' },
        payload: {
          input: {
            documentId: first.source.id,
            proposalId: pending!.proposalId,
            proposalDigest: pending!.proposalDigest
          }
        }
      });
      expect(approved.statusCode, approved.body).toBe(200);
      expect(approved.json()).toMatchObject({ version: 3, result: { status: 'committed' } });
      const afterApproval = await built.app.inject({
        method: 'POST',
        url: `${officePath}/inspect`,
        headers: owner.headers,
        payload: { input: { documentId: first.source.id } }
      });
      expect(afterApproval.statusCode, afterApproval.body).toBe(200);
      expect(afterApproval.json().version).toBe(3);
      expect(afterApproval.json().result.inspect.slides[0].notes).toBe(
        'Collaboration reviewed note'
      );
      operation = { operation: 'inspect', arguments: { documentId: first.source.id } };
      const reviewedRun = await start('inspect-approved-office-revision', {
        operation: 'inspect',
        arguments: { documentId: first.source.id },
        documentId: first.source.id,
        version: 3,
        digest: afterApproval.json().digest as string,
        format: documentFormat
      });
      await terminal(reviewedRun);
      expect(modelRequests).toBe(10);
      expect((await reconcile([reviewedRun])).statusCode).toBe(200);
      // The confirmed Document commit already advanced the catalog. A later
      // inspect of identical bytes must not rewrite its revision attribution.
      expect((await resources())[0]).toMatchObject({
        title: 'Final human title',
        status: 'reviewing',
        source: { version: 3 }
      });
      await enqueue(exportRun);
      await pool.query(
        "UPDATE collaboration_resource_projection_jobs SET available_at=now()+interval '1 hour'"
      );
      const purged = await built.app.inject({
        method: 'POST',
        url: '/api/v1/account/purge',
        headers: owner.headers,
        payload: { currentPassword: 'projection-password-123', confirmation: 'close-account' }
      });
      expect(purged.statusCode, purged.body).toBe(200);
      expect(
        (await pool.query('SELECT count(*) FROM collaboration_resource_projection_jobs')).rows[0]
          .count
      ).toBe('0');
      await expect(
        pool.query(
          'INSERT INTO collaboration_resource_projection_jobs (tenant_id,run_id,run_version) VALUES ($1,$2,1)',
          [owner.tenantId, exportRun]
        )
      ).rejects.toMatchObject({ code: '23514' });
    } finally {
      await worker?.close();
      await Promise.allSettled([...officeFibers].map((fiber) => fiber.dispose()));
      await built?.app.close();
      await new Promise<void>((done) => provider.close(() => done()));
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
      await rm(directory, { recursive: true, force: true });
    }
  }, 60000);
});
