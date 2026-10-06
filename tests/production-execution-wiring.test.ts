import { Context } from '@keeco/cordis';
import { recordApprovalFixture } from './helpers/approved-agent-fixture.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  SkillService,
  PgSkillStore,
  SkillPublicationService,
  PgSkillPublicationStore
} from '@keeco/skills';
import {
  AgentAuthoringService,
  AgentLifecycleService,
  PgAgentPlatformStore,
  newCandidateConfigurationResolution
} from '@keeco/agent-platform';
import { composeExecutionWorker, createAgentRunSessionExecutionPort } from '@keeco/execution-plane';
import {
  PgSessionStore,
  PgSessionAdmission,
  SessionService,
  SessionDelegation
} from '@keeco/session';
import { GatewaySecurityPolicyService } from '@keeco/model-gateway';
import { PgRunStore, referenceOfRun } from '@keeco/agent-runtime';
import { buildApp } from '../apps/api/src/app.js';

const describePg = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const digest = `sha256:${'a'.repeat(64)}`;
async function until(check: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('Execution did not converge');
}
describePg('production API and worker execution composition', () => {
  it('runs a registered personal account and delivers pinned Skill bytes through both assemblies with usage and traces', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Integration database required');
    const schema = `wiring_${randomBytes(8).toString('hex')}`;
    const database = { ...loaded.database, schema };
    const pool = createPool(database, () => {}, configSchema.parse({}).runtime.authority);
    const requests: string[] = [];
    const provider = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      requests.push(body);
      const parsed = JSON.parse(body) as { tools?: { function: { name: string } }[] };
      const finish = parsed.tools?.find((tool) =>
        ['agent_finish', 'agent.finish'].includes(tool.function.name)
      );
      const message = finish
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'finish-request',
                type: 'function',
                function: {
                  name: finish.function.name,
                  arguments: JSON.stringify({ status: 'completed', summary: 'confirmed' })
                }
              }
            ]
          }
        : { role: 'assistant', content: 'confirmed' };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          id: 'fixture-completion',
          object: 'chat.completion',
          model: 'fixture',
          choices: [
            {
              index: 0,
              message,
              finish_reason: finish ? 'tool_calls' : 'stop'
            }
          ],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }
        })
      );
    });
    await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Provider socket required');
    let built: Awaited<ReturnType<typeof buildApp>> | undefined;
    let worker: Awaited<ReturnType<typeof composeExecutionWorker>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const config = configSchema.parse({
        database,
        logging: { level: 'silent' },
        secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
      });
      built = await buildApp(config);
      const registered = await built.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'wiring@example.test', password: 'wiring-password-123' }
      });
      expect(registered.statusCode).toBe(201);
      const cookies = registered.headers['set-cookie'];
      const cookie = (Array.isArray(cookies) ? cookies[0] : cookies)?.split(';')[0];
      if (!cookie) throw new Error('Missing registration session');
      const headers = { cookie };
      const tenantId = registered.json().tenantId as string;
      const actor = (await built.app.inject({ url: '/api/v1/me', headers })).json().id as string;
      const connection = await built.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers,
        payload: {
          providerKey: 'wire',
          name: 'Wire',
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: 'fixture-credential'
        }
      });
      expect(connection.statusCode, connection.body).toBe(201);
      const model = await built.app.inject({
        method: 'POST',
        url: '/api/v1/models?scope=own',
        headers,
        payload: {
          providerId: connection.json().data.id,
          modelId: 'wire-model',
          upstreamModelId: 'fixture',
          displayName: 'Fixture'
        }
      });
      expect(model.statusCode, model.body).toBe(201);
      expect(
        (
          await built.app.inject({
            method: 'POST',
            url: '/api/v1/models/preference/update',
            headers,
            payload: { modelScope: 'personal', defaultModelId: 'wire-model' }
          })
        ).statusCode
      ).toBe(200);
      const policies = new GatewaySecurityPolicyService(pool);
      await policies.update(tenantId, actor, { allowTools: false });
      const refused = await built.app.inject({
        method: 'POST',
        url: '/api/self/v1/gateway/chat/completions',
        headers,
        payload: {
          model: 'wire-model',
          messages: [{ role: 'user', content: 'blocked' }],
          tools: [{}]
        }
      });
      expect(refused.statusCode, refused.body).toBe(403);
      expect(requests).toHaveLength(0);
      const key = await built.app.inject({
        method: 'POST',
        url: '/api/self/v1/gateway/api-keys',
        headers,
        payload: { name: 'policy-test' }
      });
      expect(key.statusCode, key.body).toBe(201);
      const keyDenied = await built.app.inject({
        method: 'POST',
        url: '/api/gateway/v1/chat/completions',
        headers: { authorization: `Bearer ${key.json().token}` },
        payload: {
          model: 'wire-model',
          messages: [{ role: 'user', content: 'blocked' }],
          tools: [{}]
        }
      });
      expect(keyDenied.statusCode, keyDenied.body).toBe(403);
      expect(requests).toHaveLength(0);
      const native = await built.app.inject({
        method: 'POST',
        url: '/api/v1/runs',
        headers,
        payload: { idempotencyKey: 'personal-production', prompt: 'personal native execution' }
      });
      expect(native.statusCode, native.body).toBe(202);
      await until(
        async () =>
          (
            await pool.query("SELECT 1 FROM agent_runs WHERE tenant_id=$1 AND status='succeeded'", [
              tenantId
            ])
          ).rowCount === 1
      );
      const skills = new SkillService(new PgSkillStore(pool));
      const skill = await skills.createSkill({
        tenantId,
        key: 'production-instruction',
        name: 'Instruction',
        actor
      });
      const published = await skills.publishRevision({
        tenantId,
        skillId: skill.id,
        actor,
        sourceDigest: digest,
        manifest: {
          instructionTemplate: 'PINNED_SKILL_WIRING_CANARY',
          operations: ['execute'],
          inputSchemaDigest: digest,
          outputSchemaDigest: digest
        }
      });
      const platform = new PgAgentPlatformStore(pool);
      const skillPin = await new SkillPublicationService(
        skills,
        new PgSkillPublicationStore(pool)
      ).capture(tenantId, published.revision.id);
      const lifecycle = new AgentLifecycleService(platform);
      const agents = [];
      for (const key of ['alpha', 'beta']) {
        const { agent } = await new AgentAuthoringService(platform).createAgent({
          tenantId,
          name: key,
          actor,
          spec: {
            apiVersion: 'agent.tlaic.io/v1alpha1',
            kind: 'Agent',
            metadata: { key, name: key },
            instructions: { system: 'Follow the skill' },
            executionRequirements: {
              networkPolicy: 'isolated',
              deploymentTarget: 'platform',
              sandboxProvider: ''
            },
            dependencyRequirements: [
              {
                id: 'instruction',
                kind: 'skill',
                revisionDigest:
                  key === 'alpha' ? published.revision.manifestDigest! : skillPin.revisionDigest
              }
            ],
            graph: { nodes: [], controlEdges: [] },
            triggerContract: { triggers: [{ id: 'chat', kind: 'conversation' }] }
          }
        });
        const { candidate } = await lifecycle.createCandidate({
          tenantId,
          agentId: agent.id,
          requiredSuites: ['fixture'],
          actor
        });
        // Seed an immutable release-configuration fixture; runtime resolution and
        // instruction loading below use the production database adapters.
        await platform.createOrGetCandidateConfigurationResolution(
          newCandidateConfigurationResolution({
            tenantId,
            id: `cfg_${key}`,
            agentId: agent.id,
            candidateId: candidate.id,
            candidateDigest: candidate.candidateDigest!,
            artifactRevisionId: 'fixture-artifact',
            artifactRevisionDigest: digest,
            dependencies: [
              {
                id: 'instruction',
                kind: 'skill',
                revisionId: published.revision.id,
                revisionDigest:
                  key === 'alpha' ? published.revision.manifestDigest! : skillPin.revisionDigest
              }
            ],
            models: [],
            plugins: [],
            actor,
            now: new Date()
          })
        );
        const { revision } = await recordApprovalFixture(platform, lifecycle, {
          tenantId,
          candidateId: candidate.id,
          outcome: 'approved',
          evidenceSetDigest: digest,
          waiverSetDigest: `sha256:${'0'.repeat(64)}`,
          policyRevision: 'fixture',
          attestationKeyId: 'fixture',
          attestation: 'fixture',
          actor
        });
        if (!revision) throw new Error('Revision missing');
        const { release } = await lifecycle.publishRelease({
          tenantId,
          agentId: agent.id,
          revisionId: revision.id,
          channel: 'stable',
          releaseNotes: 'test',
          actor
        });
        const installation = await lifecycle.install({
          tenantId,
          agentId: agent.id,
          releaseId: release.id,
          actor
        });
        agents.push({ agentId: agent.id, installationId: installation.id });
      }
      // US11 slice (a): the v1 collaboration face is now the session-backed
      // translation. The retired outer mechanics (agents multi-branch submit,
      // context-policy lanes, the outer run row, the store-level message
      // history) left this face — their owners keep the pins (multi-agent
      // delivery and the publication admission race: execution-binding-
      // authority suite and the WS face until slice (b); session history
      // composition: the unified-session suites). What this assembly still
      // proves end-to-end: mint → session input → ONE ledger run through the
      // REAL app pump, with the schema gate intact.
      const collaboration = await built.app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers,
        payload: { kind: 'group', purpose: 'general', title: 'Skill wiring', ownerId: actor }
      });
      expect(collaboration.statusCode, collaboration.body).toBe(201);
      const collaborationId = collaboration.json().collaboration.collaborationId as string;
      const message = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/messages`,
        headers,
        payload: {
          type: 'text',
          authorType: 'human',
          authorId: actor,
          content: 'SHARED_HISTORY_OPEN public context SHARED_HISTORY_END'
        }
      });
      expect(message.statusCode, message.body).toBe(201);
      expect(message.json()).toMatchObject({ outcome: 'posted' });
      expect(typeof message.json().inputId).toBe('string');
      const accepted = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers,
        payload: { requestKey: 'skill-api', prompt: 'Use the skill' }
      });
      expect(accepted.statusCode, accepted.body).toBe(202);
      expect(accepted.json()).toMatchObject({ outcome: 'submitted' });
      expect(typeof accepted.json().inputId).toBe('string');
      // The face's every durable fact is a session input: the message post AND
      // the run submit each mint a mainline run, and the second parks in the
      // session queue until the first settles (the scheduler then claims it and
      // the pump re-kicks) — so the converged end state is three succeeded
      // runs, the native launch plus the two translated ones.
      try {
        await until(
          async () =>
            (
              await pool.query(
                "SELECT 1 FROM agent_runs WHERE tenant_id=$1 AND status='succeeded'",
                [tenantId]
              )
            ).rowCount === 3
        );
      } catch (error) {
        const facts = await pool.query(
          `SELECT id, status, failure, driver_state FROM agent_runs WHERE tenant_id=$1 ORDER BY created_at`,
          [tenantId]
        );
        const inputs = await pool.query(
          `SELECT id, status, claim, blocked_reason FROM session_inputs WHERE tenant_id=$1 ORDER BY created_at`,
          [tenantId]
        );
        throw new Error(
          `API queue did not converge: ${JSON.stringify({ runs: facts.rows, inputs: inputs.rows })}`,
          { cause: error }
        );
      }
      // The translated run is a free run bound to the session — no agent
      // selection rides this face anymore, so no skill canary in it.
      expect(requests.some((body) => body.includes('Use the skill'))).toBe(true);
      expect(requests.filter((body) => body.includes('PINNED_SKILL_WIRING_CANARY'))).toHaveLength(
        0
      );
      const invalidPolicy = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers,
        payload: { requestKey: 'invalid-policy', prompt: 'Do not run', contextPolicy: 'invented' }
      });
      expect(invalidPolicy.statusCode).toBe(400);
      expect(invalidPolicy.json().error.code).toBe('INVALID_SUBMISSION');
      // E2: one multi-agent input must produce the same real per-agent results
      // when the API admits it and when the independent worker owns the lane.
      const selection = agents.map(({ agentId }) => ({ agentId }));
      const multiAgentText = 'Both selected agents independently confirm the request.';
      const sessionResults = async (sessionId: string) =>
        (
          await pool.query<{
            run_role: string;
            status: string;
            output: unknown;
            agent_id: string | null;
            installation_id: string | null;
          }>(
            `SELECT run_role, status, output, binding->'agent'->>'agentId' AS agent_id,
                 binding->'agent'->>'installationId' AS installation_id
            FROM agent_runs WHERE tenant_id=$1 AND input->'sessionContext'->>'sessionId'=$2
            ORDER BY run_role, binding->'agent'->>'agentId'`,
            [tenantId, sessionId]
          )
        ).rows;
      const draft = await built.app.inject({
        method: 'POST',
        url: '/api/v1/session-drafts',
        headers
      });
      expect(draft.statusCode, draft.body).toBe(201);
      const apiInput = await built.app.inject({
        method: 'POST',
        url: '/api/v1/session-inputs',
        headers,
        payload: {
          submissionToken: draft.json().submissionToken,
          kind: 'advance',
          text: multiAgentText,
          agents: selection
        }
      });
      expect([200, 202]).toContain(apiInput.statusCode);
      const apiSessionId = apiInput.json().sessionId as string;
      await until(async () => {
        const rows = await sessionResults(apiSessionId);
        return rows.length === 3 && rows.every((row) => row.status === 'succeeded');
      });
      const apiResults = await sessionResults(apiSessionId);
      expect(
        apiResults
          .filter((row) => row.run_role === 'child')
          .map((row) => row.agent_id)
          .sort()
      ).toEqual(agents.map((agent) => agent.agentId).sort());
      await built.app.close();
      built = undefined;
      let submitWorkerSelection = false;
      let workerSessionId: string | null = null;
      worker = await composeExecutionWorker({
        context: new Context(),
        config,
        afterRunPass: async (lane) => {
          if (!submitWorkerSelection || workerSessionId) return;
          if (!lane.resolveAgent) throw new Error('Worker must expose installed-agent authority');
          const sessionStore = new PgSessionStore(pool);
          const admission = new PgSessionAdmission(pool);
          const execution = createAgentRunSessionExecutionPort({
            runs: lane.service,
            graphRuns: () => lane.graphRuns ?? null,
            runStore: new PgRunStore(pool),
            workspaceId: config.runtime.workspaceId,
            nativeTools: lane.nativeTools,
            resolveAgent: lane.resolveAgent,
            session: { store: sessionStore, admission, documents: lane.documents }
          });
          const sessions: SessionService = new SessionService({
            store: sessionStore,
            admission,
            execution,
            fanoutAgents: (scope, sessionId, hint) =>
              delegations.fanoutAgentSelections(scope, sessionId, hint)
          });
          const delegations: SessionDelegation = new SessionDelegation({
            store: sessionStore,
            delegations: sessionStore,
            sessions,
            execution,
            admission
          });
          const sessionActor = {
            type: 'human' as const,
            id: actor,
            authorityCeiling: { tenantId, workspaceId: config.runtime.workspaceId }
          };
          const workerDraft = await sessions.createDraft(tenantId, sessionActor);
          const result = await sessions.submit(
            { tenantId, workspaceId: config.runtime.workspaceId },
            sessionActor,
            {
              submissionToken: workerDraft.submissionToken,
              kind: 'advance',
              text: multiAgentText,
              agents: selection
            }
          );
          expect(result.ok, JSON.stringify(result)).toBe(true);
          if (!result.ok) throw new Error(result.message);
          workerSessionId = result.sessionId;
        }
      });
      const previous = await new PgRunStore(pool).getRun(native.json().run.runId);
      const reference = previous && referenceOfRun(previous);
      if (!reference) throw new Error('Missing previous transcript');
      const submitted = await worker.service.submit(
        { idempotencyKey: 'skill-worker', prompt: 'Use worker history' },
        {
          history: { references: [reference] },
          principal: {
            tenantId,
            workspaceId: config.runtime.workspaceId,
            subject: { kind: 'user', id: actor },
            source: 'http-session',
            delegatedBy: null
          },
          agent: agents[0]!
        }
      );
      expect(submitted.outcome, JSON.stringify(submitted)).toBe('created');
      await worker.runOnce();
      expect(requests.at(-1)).toContain('PINNED_SKILL_WIRING_CANARY');
      expect(requests.at(-1)).toContain('Use worker history');
      // E01 history: the server-pinned native transcript joins the request.
      expect(requests.at(-1)).toContain('personal native execution');
      // One usage event + trace per model call: native, the two translated
      // mainline runs (message post + run submit), this worker run and the
      // API multi-agent root with its two selected-agent children.
      expect(
        (await pool.query('SELECT 1 FROM usage_events WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(7);
      expect(
        (await pool.query('SELECT 1 FROM request_traces WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(7);
      submitWorkerSelection = true;
      await until(async () => {
        await worker!.runOnce();
        if (!workerSessionId) return false;
        const rows = await sessionResults(workerSessionId);
        return rows.length === 3 && rows.every((row) => row.status === 'succeeded');
      });
      expect(await sessionResults(workerSessionId!)).toEqual(apiResults);
    } finally {
      await worker?.close();
      await built?.app.close();
      await new Promise<void>((done, reject) =>
        provider.close((error) => (error ? reject(error) : done()))
      );
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pool.end();
    }
  }, 30000);
});
