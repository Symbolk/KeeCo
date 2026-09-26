import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { CollaborationResourceService, type CollaborationResource } from '@keeco/collaboration';
import {
  COLLABORATION_OFFICE_CAPABILITY,
  DocumentResourceSources,
  PgCollaborationResources,
  PgCollaborationResourceProjection
} from '@keeco/execution-plane';
import { PgDocumentStore } from '@keeco/document';
import { buildApp } from '../apps/api/src/app.js';
import { installOffice } from './helpers/office-agent-fixture.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const officePath = '/api/v1/plugins/deployment:keeco.office.office/tools';

describePg('resource projection from production Office receipts', () => {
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
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    });
    let built: Awaited<ReturnType<typeof buildApp>> | undefined;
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
      const created = await built.app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers: owner.headers,
        payload: { kind: 'group', purpose: 'general', title: 'Resources', ownerId: owner.userId }
      });
      expect(created.statusCode, created.body).toBe(201);
      const cid = created.json().collaboration.collaborationId as string;
      const listUrl = `/api/v1/collaboration-resources?collaborationId=${cid}&kind=artifact`;
      const resources = async () => {
        const response = await built!.app.inject({ url: listUrl, headers: owner.headers });
        expect(response.statusCode, response.body).toBe(200);
        return response.json().data as CollaborationResource[];
      };
      const start = async (requestKey: string) => {
        const response = await built!.app.inject({
          method: 'POST',
          url: `/api/v1/collaborations/${cid}/runs`,
          headers: owner.headers,
          payload: {
            requestKey,
            prompt: 'Perform the requested Office operation',
            modelPreference: 'projection'
          }
        });
        expect(response.statusCode, response.body).toBe(202);
        return response.json().run.runId as string;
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
      // Durable terminal state survives a catalog failure; restart must drain its repair work.
      await pool.query(`CREATE FUNCTION reject_projection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected projection fault'; END; $$;
        CREATE TRIGGER reject_projection BEFORE INSERT ON collaboration_resources FOR EACH ROW EXECUTE FUNCTION reject_projection()`);
      const firstRun = await start('create-native');
      await terminal(firstRun);
      expect(await resources()).toEqual([]);
      await expect
        .poll(
          async () =>
            Number(
              (
                await pool.query(
                  'SELECT failures FROM collaboration_resource_projection_jobs WHERE run_id=$1',
                  [firstRun]
                )
              ).rows[0]?.failures ?? 0
            ),
          { timeout: 5000 }
        )
        .toBeGreaterThan(0);
      expect(modelRequests).toBe(2);
      await built.app.close();
      built = undefined;
      await pool.query('DROP TRIGGER reject_projection ON collaboration_resources');
      await pool.query('UPDATE collaboration_resource_projection_jobs SET available_at=now()');
      built = await buildApp(config);
      await expect.poll(async () => (await resources()).length, { timeout: 5000 }).toBe(1);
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
      const secondRun = await start('inspect-updated');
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
      operation = {
        operation: 'export',
        arguments: { documentId: first.source.id, baseVersion: 2, baseDigest: edited.json().digest }
      };
      const exportRun = await start('export-updated');
      await terminal(exportRun);
      expect((await reconcile([exportRun])).statusCode).toBe(200);
      // Exercise repair fencing directly against the same real source/catalog stores.
      // Identity is explicit here; HTTP session and membership checks are exercised separately.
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
          "UPDATE agent_calls SET capability_version='unavailable' WHERE run_id=$1 AND kind='tool' RETURNING id",
          [firstNative]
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
      operation = {
        operation: 'propose',
        arguments: {
          documentId: first.source.id,
          baseVersion: 2,
          baseDigest: beforeProposal.json().digest,
          commands: [{ type: 'setNotes', slideId, text: 'Collaboration reviewed note' }]
        }
      };
      const proposalRun = await start('collaborative-office-proposal');
      await terminal(proposalRun);
      const proposalCalls = await pool.query(
        `SELECT c.status,c.input FROM agent_calls c
         JOIN collaboration_runs r ON r.inner_run_id=c.run_id
         WHERE r.id=$1 AND c.kind='tool'`,
        [proposalRun]
      );
      expect(proposalCalls.rows).toHaveLength(1);
      expect(proposalCalls.rows[0]).toMatchObject({
        status: 'succeeded',
        input: {
          operation: 'propose',
          arguments: { documentId: first.source.id, baseVersion: 2 }
        }
      });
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
      const reviewedRun = await start('inspect-approved-office-revision');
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
      await built?.app.close();
      await new Promise<void>((done) => provider.close(() => done()));
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
      await rm(directory, { recursive: true, force: true });
    }
  }, 60000);
});
