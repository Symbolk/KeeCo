import { approvedOfficeAgent, installOffice } from './helpers/office-agent-fixture.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Context, type Fiber } from '@keeco/cordis';
import { CollaborationService, PgCollaborationStore } from './helpers/retired-collaboration/index.js';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { approvalDigest, PgRunStore, type ExecutionPrincipal } from '@keeco/agent-runtime';
import { PgSessionAdmission, PgSessionStore, SessionService } from '@keeco/session';
import {
  AccountIdentityService,
  AccountParticipationService,
  LoginThrottle
} from '@keeco/identity';
import {
  COLLABORATION_OFFICE_CAPABILITY,
  composeExecutionWorker,
  createAgentRunSessionExecutionPort
} from '@keeco/execution-plane';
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
    const pool = createPool(database, () => {}, configSchema.parse({}).runtime.authority);
    const directory = await mkdtemp(join(tmpdir(), 'keeco-person-document-'));
    const requests: Record<string, unknown>[] = [];
    const createOperation = {
      operation: 'create',
      arguments: { title: 'Generated research', theme: 'business' }
    };
    let officeOperation: { operation: string; arguments: Record<string, unknown> } =
      createOperation;
    const provider = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      const parsed = JSON.parse(body) as {
        messages: { role: string }[];
        tools?: { function: { name: string } }[];
      };
      requests.push(parsed);
      const currentTurn = parsed.messages.slice(1 + parsed.messages.findLastIndex((message) => message.role === 'user'));
      const hasResult = currentTurn.some((message) => message.role === 'tool');
      const tool =
        parsed.tools?.find((entry) => entry.function.name === COLLABORATION_OFFICE_CAPABILITY)
          ?.function.name ?? parsed.tools?.[0]?.function.name;
      const finishTool = parsed.tools?.find((entry) =>
        ['agent.finish', 'agent_finish'].includes(entry.function.name)
      )?.function.name;
      const shouldFinish = hasResult && finishTool !== undefined;
      const message =
        hasResult && !shouldFinish
          ? { role: 'assistant', content: 'Document created from the observed tool result.' }
          : {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: shouldFinish ? 'finish-tool-call' : 'office-tool-call',
                  type: 'function',
                  function: {
                    name: shouldFinish ? finishTool : tool,
                    arguments: JSON.stringify(
                      shouldFinish
                        ? {
                            status: 'completed',
                            summary: 'Document created from the observed tool result.'
                          }
                        : officeOperation
                    )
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
          choices: [
            { index: 0, message, finish_reason: hasResult && !shouldFinish ? 'stop' : 'tool_calls' }
          ],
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
      // US11 slice (c): the transitional CollaborationService lane can no
      // longer authorize the native Office capability — its context reader
      // retired with the outer aggregate, so a context-free inner run fails
      // the sealed-lane fence BY DESIGN. The native document-creation proofs
      // therefore drive the production path end to end: ONE unified Session
      // minted through the translated legacy REST face, one admitted input
      // through the runs face, and the app's own pump converging the
      // session-bound run whose Office call authorizes through the session
      // roster (run.session_id + an active human member).
      const minted = await app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers: { cookie: person.cookie },
        payload: { kind: 'group', purpose: 'general', title: 'Research', ownerId: person.id }
      });
      expect(minted.statusCode, minted.body).toBe(201);
      const nativeHandle = minted.json().collaboration.collaborationId as string;
      const nativeSubmitted = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${nativeHandle}/runs`,
        headers: { cookie: person.cookie },
        payload: { requestKey: 'office-native', prompt: 'Create a document in this collaboration' }
      });
      expect(nativeSubmitted.statusCode, nativeSubmitted.body).toBe(202);
      expect(nativeSubmitted.json()).toMatchObject({ outcome: 'submitted' });
      const nativeSessionId = (
        await pool.query<{ session_id: string }>(
          `SELECT session_id FROM session_aliases
           WHERE tenant_id=$1 AND source_kind='collaboration' AND source_id=$2`,
          [person.tenantId, nativeHandle]
        )
      ).rows[0]!.session_id;
      // Session-created documents are scoped effects: create is waived even
      // under always_ask. Human edits below invalidate that waiver for changes.
      const nativeRunId = (
        await pool.query<{ id: string }>(
          'SELECT id FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
          [nativeSessionId]
        )
      ).rows[0]!.id;
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                'SELECT count(*)::int AS count FROM document_revisions WHERE tenant_id=$1 AND owner_user_id=$2',
                [person.tenantId, person.id]
              )
            ).rows[0].count,
          { timeout: 30000 }
        )
        .toBe(1);
      // The document lands mid-run; the run itself settles a beat later.
      await expect
        .poll(
          async () =>
            (
              await pool.query(
                `SELECT count(*)::int AS count FROM agent_runs
                 WHERE session_id=$1 AND status='succeeded'`,
                [nativeSessionId]
              )
            ).rows[0].count,
          { timeout: 30000 }
        )
        .toBe(1)
        .catch(async (cause: unknown) => {
          const runs = await pool.query(
            'SELECT id,status,failure,output FROM agent_runs WHERE session_id=$1',
            [nativeSessionId]
          );
          const calls = await pool.query(
            `SELECT id,kind,capability_id,status,error FROM agent_calls
             WHERE run_id=$1 ORDER BY created_at DESC LIMIT 10`,
            [nativeRunId]
          );
          const correlations = await pool.query(
            `SELECT call_id,provider_or_tool,dispatch_state,receipt_recorded_at
             FROM agent_call_correlations WHERE run_id=$1
             ORDER BY intent_recorded_at DESC LIMIT 10`,
            [nativeRunId]
          );
          const inputs = await pool.query(
            `SELECT input_id,session_event_seq,processed_event_seq,delivery_boundary
             FROM agent_run_inputs WHERE run_id=$1 LIMIT 10`,
            [nativeRunId]
          );
          throw new Error(
            `Native Office run failed to settle: ${JSON.stringify({ runs: runs.rows, calls: calls.rows, correlations: correlations.rows, inputs: inputs.rows, providerRequests: requests.length })}`,
            { cause }
          );
        });
      expect(
        (
          (
            await app.inject({
              url: `/api/v1/runs/${nativeRunId}/approvals`,
              headers: { cookie: person.cookie }
            })
          ).json().approvals ?? []
        ).filter((approval: { actionable?: boolean }) => approval.actionable)
      ).toEqual([]);
      // The Office call authorized through the roster and settled cleanly:
      // one succeeded native tool call on the session run, with the per-call
      // Cordis scope release confirmed by its owner (B05/V87 — the fact the
      // retired collaboration activity projection rendered as a section).
      expect(
        (
          await pool.query(
            `SELECT 1 FROM agent_calls c JOIN agent_runs n ON n.id=c.run_id
             WHERE n.session_id=$1 AND c.kind='tool' AND c.capability_id=$2 AND c.status='succeeded'`,
            [nativeSessionId, COLLABORATION_OFFICE_CAPABILITY]
          )
        ).rowCount
      ).toBe(1);
      expect(
        (
          await pool.query<{ release: string }>(
            `SELECT result->'cordisScope'->>'release' AS release FROM agent_calls c
             JOIN agent_runs n ON n.id=c.run_id
             WHERE n.session_id=$1 AND c.kind='tool' AND c.capability_id=$2`,
            [nativeSessionId, COLLABORATION_OFFICE_CAPABILITY]
          )
        ).rows[0]?.release
      ).toBe('confirmed');
      const correlation = (
        await pool.query<{
          id: string;
          kind: string;
          task_id: string;
          generation: string;
          round: string;
        }>(
          `SELECT id,kind,task_id,generation,input->>'round' AS round
           FROM agent_calls
           WHERE run_id IN (SELECT id FROM agent_runs WHERE session_id=$1)
             AND kind IN ('model','tool')
           ORDER BY (input->>'round')::int`,
          [nativeSessionId]
        )
      ).rows;
      // One ledger task carries the whole exchange: the model round that
      // triggers Office, its receipt, and the explicit completion round.
      expect(correlation.map((row) => row.kind)).toEqual(['model', 'tool', 'model', 'tool']);
      expect(new Set(correlation.map((row) => row.task_id)).size).toBe(1);
      expect(new Set(correlation.map((row) => row.generation)).size).toBe(1);
      expect(Number(correlation[1]?.round)).toBe(Number(correlation[0]?.round) + 1);
      expect(
        (
          await pool.query<{ body: string }>(
            `SELECT concat(c.input::text, coalesce(c.result::text, ''), coalesce(c.error::text, '')) AS body
             FROM agent_calls c JOIN agent_runs n ON n.id=c.run_id
             WHERE n.session_id=$1`,
            [nativeSessionId]
          )
        ).rows
          .map((row) => row.body)
          .join('\n')
      ).not.toContain('protocol-fixture-key');
      // The native Collaboration path has already succeeded before any Agent
      // publication or tenant Agent-plugin installation exists.
      await installOffice(pool, person.tenantId);
      const alpha = await approvedOfficeAgent(pool, person.tenantId, person.id, 'personal-alpha');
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

      // The next modification targets the human's latest revision, so the
      // original AI create receipt must no longer waive approval.
      officeOperation = {
        operation: 'transact',
        arguments: {
          documentId,
          baseVersion: 2,
          baseDigest: edit.json().digest,
          commands: [{ type: 'setNotes', slideId, text: 'Approved continuation after human edit' }]
        }
      };
      const changed = await app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${nativeHandle}/runs`,
        headers: { cookie: person.cookie },
        payload: {
          requestKey: 'modify-human-revision',
          prompt: 'Update the notes on the human-edited document'
        }
      });
      expect(changed.statusCode, changed.body).toBe(202);
      const changeRunId = (
        await pool.query<{ id: string }>(
          'SELECT id FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
          [nativeSessionId]
        )
      ).rows[0]!.id;
      const approvals = async () =>
        ((
          await app.inject({
            url: `/api/v1/runs/${changeRunId}/approvals`,
            headers: { cookie: person.cookie }
          })
        ).json().approvals ?? []) as {
          callId: string;
          requestDigest: string;
          actionable: boolean;
        }[];
      await expect
        .poll(async () => (await approvals()).find((approval) => approval.actionable), {
          timeout: 30000
        })
        .toBeTruthy();
      expect(
        (
          await pool.query(
            'SELECT max(version)::int AS version FROM document_revisions WHERE tenant_id=$1 AND document_id=$2',
            [person.tenantId, documentId]
          )
        ).rows[0].version
      ).toBe(2);
      const pendingChange = (await approvals()).find((approval) => approval.actionable)!;
      const decision = await app.inject({
        method: 'POST',
        url: `/api/v1/runs/${changeRunId}/approvals/${pendingChange.callId}`,
        headers: { cookie: person.cookie },
        payload: { decision: 'approved', requestDigest: pendingChange.requestDigest }
      });
      expect(decision.statusCode, decision.body).toBe(200);
      await expect
        .poll(
          async () =>
            (await pool.query('SELECT status FROM agent_runs WHERE id=$1', [changeRunId])).rows[0]
              ?.status,
          { timeout: 30000 }
        )
        .toBe('succeeded');
      officeOperation = createOperation;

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
      const nativePreflight = await worker.service.prepareModelSelection(
        {
          idempotencyKey: 'office-worker-native-probe',
          prompt: 'Create an Office document from the independent worker',
          tools: [COLLABORATION_OFFICE_CAPABILITY]
        },
        { principal: principal(person.tenantId, person.id) }
      );
      expect(nativePreflight.outcome, JSON.stringify(nativePreflight)).toBe('resolved');
      // US11 slice (c): the transitional lane above no longer executes Office
      // (its inner runs carry no collaboration context, so the sealed-lane
      // fence refuses them). Its remaining authority pin is the plugin-plan
      // gate: unreviewed provider closures never become runnable tools through
      // the direct port (the retired v1 route refused them as
      // PLUGIN_PLAN_REQUIRED).
      const collaborationId = `colb_doc_${randomBytes(6).toString('hex')}`;
      await new PgCollaborationStore(pool).createCollaboration({
        collaborationId,
        kind: 'group',
        purpose: 'general',
        title: 'Research',
        ownerId: person.id,
        tenantId: person.tenantId,
        workspaceId: config.runtime.workspaceId,
        now: new Date()
      });
      const workerCollaboration = new CollaborationService({
        store: new PgCollaborationStore(pool),
        runs: worker.service,
        runLedger: ledger,
        scope: { tenantId: person.tenantId, workspaceId: config.runtime.workspaceId },
        nativeTools: [COLLABORATION_OFFICE_CAPABILITY]
      });
      expect(
        await workerCollaboration.submitRun({
          collaborationId,
          requestKey: 'office-agent-plan',
          prompt: 'Create a document',
          agents: [alpha.agentId],
          agentPlugins: [{ agentId: alpha.agentId, plugins: [] }],
          principal: { subjectKind: 'user', subjectId: person.id, source: 'http-session' }
        })
      ).toMatchObject({ outcome: 'rejected-plugin-plan' });
      // The worker-side native proof drives a unified Session through the
      // SAME production composition the CLI worker entry mounts
      // (createAgentRunSessionExecutionPort over this worker's own
      // AgentRunService), then this worker's dispatch pass converges the
      // session-bound run and its Office tool call.
      const sessionStore = new PgSessionStore(pool);
      const sessionAdmission = new PgSessionAdmission(pool);
      const sessions = new SessionService({
        store: sessionStore,
        admission: sessionAdmission,
        execution: createAgentRunSessionExecutionPort({
          session: { store: sessionStore, admission: sessionAdmission },
          runs: worker.service,
          runStore: ledger,
          workspaceId: config.runtime.workspaceId,
          nativeTools: [COLLABORATION_OFFICE_CAPABILITY]
        }),
        kick: () => undefined
      });
      const { session: workerSession } = await sessionStore.ensureSessionByAlias({
        tenantId: person.tenantId,
        workspaceId: config.runtime.workspaceId,
        sourceKind: 'collaboration',
        sourceId: `colb_doc_${randomBytes(6).toString('hex')}`,
        ownerType: 'human',
        ownerId: person.id,
        title: 'Research',
        now: new Date()
      });
      const workerDraft = await sessions.createDraft(person.tenantId, {
        type: 'human',
        id: person.id
      });
      const workerSubmitted = await sessions.submit(
        { tenantId: person.tenantId, workspaceId: config.runtime.workspaceId },
        { type: 'human', id: person.id },
        {
          submissionToken: workerDraft.submissionToken,
          sessionId: workerSession.id,
          kind: 'advance',
          text: 'Create an Office document from the independent worker'
        }
      );
      expect(workerSubmitted).toMatchObject({ ok: true });
      const workerRunId = (
        await pool.query<{ id: string }>(
          'SELECT id FROM agent_runs WHERE session_id=$1 ORDER BY created_at DESC LIMIT 1',
          [workerSession.id]
        )
      ).rows[0]!.id;
      // The worker session runs under the same on-demand approval default:
      // the owning human decides the office mutation through the ledger's
      // approval face (the same decide the HTTP route drives), then this
      // worker's dispatch pass converges the approved call.
      const settleSession = async () => {
        for (let i = 0; i < 8; i++) {
          await worker!.runOnce();
          const run = await ledger.getRun(workerRunId);
          if (run && ['succeeded', 'failed', 'canceled'].includes(run.status)) return run;
          const asked = (await ledger.listCalls(workerRunId)).find(
            (call) => call.approval?.status === 'pending'
          );
          if (run?.status === 'running' && asked?.approval) {
            const decided = await ledger.decideApproval({
              runId: workerRunId,
              callId: asked.id,
              decision: 'approved',
              requestDigest: approvalDigest(run, asked),
              principal: principal(person.tenantId, person.id),
              now: new Date()
            });
            expect(decided.outcome).toBe('decided');
          }
        }
        throw new Error('Worker session run did not settle');
      };
      expect((await settleSession()).status).toBe('succeeded');
      expect(
        (
          await pool.query(
            'SELECT 1 FROM agent_calls WHERE run_id=$1 AND capability_id=$2 AND status=$3',
            [workerRunId, COLLABORATION_OFFICE_CAPABILITY, 'succeeded']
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
      ).toBe(8);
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
      ).toEqual([1, 2, 3]);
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
  }, 120000);
});
