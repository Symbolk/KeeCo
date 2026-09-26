import { Context } from 'cordis';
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
import { composeExecutionWorker } from '@keeco/execution-plane';
import { GatewaySecurityPolicyService } from '@keeco/model-gateway';
import { PgRunStore, referenceOfRun } from '@keeco/agent-runtime';
import {
  CollaborationContextService,
  CollaborationService,
  PgCollaborationStore
} from '@keeco/collaboration';
import { buildApp } from '../apps/api/src/app.js';
import { publishedAgentResolverOf } from '../apps/api/src/collaboration-agents.js';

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
    const pool = createPool(database, () => {});
    const requests: string[] = [];
    const provider = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      requests.push(body);
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          id: 'fixture-completion',
          object: 'chat.completion',
          model: 'fixture',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'confirmed' },
              finish_reason: 'stop'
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
      const collaboration = await built.app.inject({
        method: 'POST',
        url: '/api/v1/collaborations',
        headers,
        payload: { kind: 'group', purpose: 'general', title: 'Skill wiring', ownerId: actor }
      });
      expect(collaboration.statusCode).toBe(201);
      const collaborationId = collaboration.json().collaboration.collaborationId as string;
      const sharedHistory = `SHARED_HISTORY_OPEN ${'public context '.repeat(180)} SHARED_HISTORY_END`;
      const message = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/messages`,
        headers,
        payload: { type: 'text', authorType: 'human', authorId: actor, content: sharedHistory }
      });
      expect(message.statusCode, message.body).toBe(201);
      const accepted = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaboration.json().collaboration.collaborationId}/runs`,
        headers,
        payload: {
          requestKey: 'skill-api',
          prompt: 'Use the skill',
          agents: agents.map((agent) => agent.agentId)
        }
      });
      expect(accepted.statusCode, accepted.body).toBe(202);
      await until(
        async () =>
          (
            await pool.query("SELECT 1 FROM agent_runs WHERE tenant_id=$1 AND status='succeeded'", [
              tenantId
            ])
          ).rowCount === 3
      );
      expect(requests.filter((body) => body.includes('PINNED_SKILL_WIRING_CANARY'))).toHaveLength(
        2
      );
      expect(requests.filter((body) => body.includes(sharedHistory))).toHaveLength(2);
      const invalidPolicy = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers,
        payload: { requestKey: 'invalid-policy', prompt: 'Do not run', contextPolicy: 'invented' }
      });
      expect(invalidPolicy.statusCode).toBe(400);
      const isolated = await built.app.inject({
        method: 'POST',
        url: `/api/v1/collaborations/${collaborationId}/runs`,
        headers,
        payload: {
          requestKey: 'isolated-policy',
          prompt: 'ISOLATED_QUESTION',
          contextPolicy: 'isolated',
          agents: [agents[0]!.agentId]
        }
      });
      expect(isolated.statusCode, isolated.body).toBe(202);
      await until(
        async () =>
          (
            await pool.query("SELECT 1 FROM agent_runs WHERE tenant_id=$1 AND status='succeeded'", [
              tenantId
            ])
          ).rowCount === 4
      );
      expect(requests.at(-1)).toContain('ISOLATED_QUESTION');
      expect(requests.at(-1)).toContain('PINNED_SKILL_WIRING_CANARY');
      const selectedOuter = await new PgCollaborationStore(pool).getOuterRun(
        isolated.json().run.runId
      );
      expect(selectedOuter?.branches).toHaveLength(1);
      expect(
        (await new PgRunStore(pool).getRun(selectedOuter!.innerRunId!))?.binding?.agent?.agentId
      ).toBe(agents[0]!.agentId);
      expect(requests.at(-1)).not.toContain('SHARED_HISTORY');
      await built.app.close();
      built = undefined;
      const collaborationStore = new PgCollaborationStore(pool);
      const outer = await collaborationStore.getOuterRun(accepted.json().run.runId);
      if (!outer?.context) throw new Error('Production collaboration context was not captured');
      const compacted = await new CollaborationContextService(collaborationStore).compact(
        collaborationId,
        new Date()
      );
      expect(compacted?.created).toBe(true);
      worker = await composeExecutionWorker({ context: new Context(), config });
      const previous = await new PgRunStore(pool).getRun(native.json().run.runId);
      const reference = previous && referenceOfRun(previous);
      if (!reference) throw new Error('Missing previous transcript');
      const submitted = await worker.service.submit(
        { idempotencyKey: 'skill-worker', prompt: 'Use worker history' },
        {
          history: { references: [reference] },
          context: outer.context,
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
      expect(requests.at(-1)).toContain('personal native execution');
      expect(requests.at(-1)).toContain('Excerpt');
      expect(requests.at(-1)).toContain('SHARED_HISTORY_OPEN');
      expect(requests.at(-1)).toContain('SHARED_HISTORY_END');
      expect(requests.at(-1)).not.toContain(sharedHistory);
      expect(
        (await collaborationStore.listMessages(collaborationId, { limit: 10 }))[0]?.content
      ).toBe(sharedHistory);
      expect(
        (await pool.query('SELECT 1 FROM usage_events WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(5);
      expect(
        (await pool.query('SELECT 1 FROM request_traces WHERE tenant_id=$1', [tenantId])).rowCount
      ).toBe(5);
      const beforeRuns = (await pool.query('SELECT id FROM agent_runs')).rowCount;
      const beforeRequests = requests.length;
      const publishedResolver = publishedAgentResolverOf(lifecycle);
      const racing = new CollaborationService({
        store: collaborationStore,
        runs: worker.service,
        runLedger: new PgRunStore(pool),
        scope: { tenantId, workspaceId: config.runtime.workspaceId },
        context: new CollaborationContextService(collaborationStore),
        publishedAgents: {
          async resolve(input) {
            const selected = await publishedResolver.resolve(input);
            if (!selected?.pin) throw new Error('Published selection missing');
            await pool.query('UPDATE agent_installations SET version=version+1 WHERE id=$1', [
              selected.pin.installationId
            ]);
            return selected;
          }
        }
      });
      const drifted = await racing.submitRun({
        collaborationId,
        requestKey: 'publication-admission-race',
        prompt: 'Must not mix old prompt with a new installation generation',
        agents: [agents[0]!.agentId],
        principal: { subjectKind: 'user', subjectId: actor, source: 'ws-session' }
      });
      expect(drifted).toMatchObject({
        outcome: 'created',
        run: { status: 'failed', failure: { message: 'Inner submission refused: agent_pin_drift' } }
      });
      await worker.runOnce();
      expect((await pool.query('SELECT id FROM agent_runs')).rowCount).toBe(beforeRuns);
      expect(requests).toHaveLength(beforeRequests);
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
