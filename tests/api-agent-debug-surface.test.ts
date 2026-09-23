import { execFileSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  AgentAuthoringService,
  AgentDebugService,
  AgentAdmissionService,
  CandidateConfigurationService,
  NativeAgentBuildService,
  CandidateEvidenceService,
  InMemoryAgentPlatformStore,
  isGraphAgentSpec,
  parseAgentSpec,
  type AgentRecord
} from '@keeco/agent-platform';
import { registerAgentDebugRoutes } from '../apps/api/src/agent-debug.js';
import { registerAgentCandidateEvidenceRoutes } from '../apps/api/src/agent-candidate-evidence.js';

/**
 * Agent debug surface (P19 batch 26): debug snapshot mint + replay, debug
 * runtime revision compile (digests, execution mode + memory projections,
 * TTL), execution admission as a real tracked row (runtime authority
 * 'debug'), and server-executed candidate validations. Assertions mirror
 * the frontend contract (src/client/shared/api/agentLifecycle.ts).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

function makePool(captured: CapturedQuery[]) {
  return {
    query: async (sql: string, params: unknown[]) => {
      captured.push({ sql, params });
      return { rows: [] };
    }
  } as never;
}

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: 'support-bot', name: 'Support Bot' },
  instructions: { system: 'You help users.' }
} as const;

async function harness(options: { spec?: unknown } = {}) {
  const store = new InMemoryAgentPlatformStore();
  const authoring = new AgentAuthoringService(store);
  const { agent } = await authoring.createAgent({
    tenantId: 't1',
    name: 'Support Bot',
    actor: 'author-1',
    spec: options.spec ?? SPEC
  });
  const captured: CapturedQuery[] = [];
  const server = Fastify({ logger: false });
  server.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) =>
    done(null, JSON.parse(body as string))
  );
  const actor = { tenantId: 't1', userId: 'user-1' };
  const debug = new AgentDebugService(store);
  registerAgentDebugRoutes(server, {
    debug,
    pool: makePool(captured),
    resolveActor: () => actor
  });
  const evidence = new CandidateEvidenceService(store);
  const admission = new AgentAdmissionService(
    store,
    new CandidateConfigurationService(store),
    async (who) => who.userId === actor.userId
  );
  registerAgentCandidateEvidenceRoutes(server, { evidence, admission, resolveActor: () => actor });
  cleanup.push(() => server.close());
  return { server, store, debug, evidence, agent: agent as AgentRecord, captured };
}

async function mintSnapshot(server: FastifyInstance, agentId: string) {
  const response = await server.inject({
    method: 'POST',
    url: `/api/v1/agents/debug-snapshots?agentId=${agentId}`
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; behaviorDigest: string; authorityDigest: string };
}

describe('agent debug surface', () => {
  it('refuses the actual client graph draft before creating an executable debug revision', async () => {
    const clientForms = JSON.parse(
      execFileSync(
        process.execPath,
        [
          'node_modules/tsx/dist/cli.mjs',
          '--tsconfig',
          'src/client/tsconfig.json',
          'tests/fixtures/agent-definition/from-client.mjs'
        ],
        { encoding: 'utf8' }
      )
    ) as Record<string, unknown>;
    const spec = parseAgentSpec(clientForms.agent);
    expect(isGraphAgentSpec(spec)).toBe(true);
    const { server, agent, captured } = await harness({ spec });
    const snapshot = await mintSnapshot(server, agent.id);

    const response = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: {}
    });

    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe('agent_graph_unsupported');
    expect(captured).toEqual([]);
  });

  it('mints a debug snapshot and replays idempotently', async () => {
    const { server, agent } = await harness();
    const first = await mintSnapshot(server, agent.id);
    expect(first.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(first.authorityDigest).toBe(first.behaviorDigest);

    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots?agentId=${agent.id}`
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(first.id);
  });

  it('compiles a debug runtime revision with projected mode/memory/triggers and TTL', async () => {
    const { server, agent } = await harness();
    const snapshot = await mintSnapshot(server, agent.id);
    const response = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: { ttlSeconds: 3600 }
    });
    expect(response.statusCode).toBe(201);
    const revision = response.json() as {
      id: string;
      revisionDigest: string;
      executionMode: string;
      memoryConfigured: boolean;
      triggers: Array<{ triggerId: string; kind: string }>;
      expiresAt: string;
      agentAuthoringSnapshotId: string;
    };
    expect(revision.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(revision.revisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(revision.executionMode).toBe('sandbox');
    expect(revision.memoryConfigured).toBe(false);
    expect(revision.triggers).toEqual([{ triggerId: 'agent-debug-manual', kind: 'manual' }]);
    expect(revision.agentAuthoringSnapshotId).toBe(snapshot.id);
    const ttlMs = new Date(revision.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(3_500_000);
    expect(ttlMs).toBeLessThanOrEqual(3_600_000);

    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: { ttlSeconds: 3600 }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(revision.id);
  });

  it('projects memoryConfigured from memory plugin bindings', async () => {
    const { server, agent } = await harness({
      spec: {
        ...SPEC,
        pluginBindings: [
          {
            id: 'mem-1',
            pluginDependencyId: `sha256:${'d'.repeat(64)}`,
            operations: ['append_message', 'recall_context']
          }
        ]
      }
    });
    const snapshot = await mintSnapshot(server, agent.id);
    const response = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: {}
    });
    expect(response.statusCode).toBe(201);
    expect((response.json() as { memoryConfigured: boolean }).memoryConfigured).toBe(true);
  });

  it('admits a debug execution as a real tracked row with runtime authority debug', async () => {
    const { server, agent, captured } = await harness();
    const snapshot = await mintSnapshot(server, agent.id);
    const compiled = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: {}
    });
    const revision = compiled.json() as { id: string; revisionDigest: string };

    const admitted = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agent.id}&agentDebugRuntimeRevisionId=${revision.id}`,
      payload: { payload: { message: 'hello' } }
    });
    expect(admitted.statusCode).toBe(201);
    const body = admitted.json() as {
      executionId: string;
      agentDebugRuntimeRevisionId: string;
      runtimeRevisionDigest: string;
      agentPlanDigest: string;
      created: boolean;
    };
    expect(body.executionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(body.agentDebugRuntimeRevisionId).toBe(revision.id);
    expect(body.runtimeRevisionDigest).toBe(revision.revisionDigest);
    expect(body.agentPlanDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(body.created).toBe(true);

    const insert = captured.find((entry) => entry.sql.includes('INSERT INTO agent_executions'));
    expect(insert).toBeDefined();
    expect(insert!.sql).toContain("'debug'");
    expect(insert!.params).toEqual(
      expect.arrayContaining([revision.id, revision.revisionDigest, 'user-1'])
    );
  });

  it('rejects admission for unknown revision, expired revision, inadmissible trigger and missing payload', async () => {
    const { server, agent, store } = await harness();
    const snapshot = await mintSnapshot(server, agent.id);
    const compiled = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agent.id}&agentAuthoringSnapshotId=${snapshot.id}`,
      payload: {}
    });
    const revision = compiled.json() as { id: string };

    const url = (revisionId: string) =>
      `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agent.id}&agentDebugRuntimeRevisionId=${revisionId}`;

    const unknown = await server.inject({
      method: 'POST',
      url: url('adbg_missing'),
      payload: { payload: {} }
    });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('agent_debug_revision_not_found');

    const past = new Date(Date.now() - 3_600_000);
    await store.insertAgentDebugRevision({
      id: 'adbg_expired',
      tenantId: 't1',
      agentId: agent.id,
      snapshotId: snapshot.id,
      behaviorDigest: 'sha256:' + 'a'.repeat(64),
      revisionDigest: 'sha256:' + 'b'.repeat(64),
      planDigest: 'sha256:' + 'c'.repeat(64),
      executionMode: 'sandbox',
      memoryConfigured: false,
      triggers: [{ triggerId: 'agent-debug-manual', kind: 'manual' }],
      environmentId: '',
      createdBy: 'author-1',
      createdAt: past,
      expiresAt: past
    });
    const expired = await server.inject({
      method: 'POST',
      url: url('adbg_expired'),
      payload: { payload: {} }
    });
    expect(expired.statusCode).toBe(422);
    expect(expired.json().error.code).toBe('agent_debug_revision_expired');

    const badTrigger = await server.inject({
      method: 'POST',
      url: url(revision.id),
      payload: { triggerId: 'nope', payload: {} }
    });
    expect(badTrigger.statusCode).toBe(422);
    expect(badTrigger.json().error.code).toBe('agent_debug_trigger_not_admissible');

    const noPayload = await server.inject({ method: 'POST', url: url(revision.id), payload: {} });
    expect(noPayload.statusCode).toBe(400);
  });
});

describe('agent candidate validations', () => {
  async function seededCandidate(h: Awaited<ReturnType<typeof harness>>) {
    const { candidate } = await new NativeAgentBuildService(h.store, async () => true).build(
      { tenantId: 't1', userId: 'user-1' },
      { agentId: h.agent.id, expectedDraftVersion: 1 }
    );
    return candidate;
  }

  it('runs all server platform suites with the original empty-body request', async () => {
    const h = await harness({
      spec: {
        ...SPEC,
        executionRequirements: {
          deploymentTarget: 'platform',
          sandboxProvider: '',
          networkPolicy: 'isolated'
        }
      }
    });
    const candidate = await seededCandidate(h);
    const response = await h.server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/validations?agentId=${h.agent.id}&candidateId=${candidate.id}`,
      payload: {}
    });
    expect(response.statusCode).toBe(200);
    const list = response.json() as Array<{
      suite: string;
      result: string;
      evidenceDigest: string;
    }>;
    expect(list).toHaveLength(5);
    expect(list[0]!.suite).toBe('workflow-static');
    expect(list.every((row) => row.result === 'passed')).toBe(true);
    expect(list[0]!.evidenceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('rejects client-provided reports instead of promoting them to validation', async () => {
    const h = await harness({
      spec: {
        ...SPEC,
        executionRequirements: {
          deploymentTarget: 'platform',
          sandboxProvider: '',
          networkPolicy: 'isolated'
        }
      }
    });
    const candidate = await seededCandidate(h);
    const url = `/api/v1/agents/candidates/validations?agentId=${h.agent.id}&candidateId=${candidate.id}`;
    for (const payload of [{ suite: 'policy', result: 'passed' }, { outcome: 'approved' }, []]) {
      const response = await h.server.inject({ method: 'POST', url, payload });
      expect(response.statusCode).toBe(400);
    }
    expect(
      await h.evidence.listEvidence({ tenantId: 't1', userId: 'user-1' }, h.agent.id, candidate.id)
    ).toEqual([]);
  });

  it('rejects unknown candidates and suite without result', async () => {
    const h = await harness({
      spec: {
        ...SPEC,
        executionRequirements: {
          deploymentTarget: 'platform',
          sandboxProvider: '',
          networkPolicy: 'isolated'
        }
      }
    });
    const missing = await h.server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/validations?agentId=${h.agent.id}&candidateId=cnd_missing`,
      payload: {}
    });
    expect(missing.statusCode).toBe(404);

    const candidate = await seededCandidate(h);
    const noResult = await h.server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/validations?agentId=${h.agent.id}&candidateId=${candidate.id}`,
      payload: { suite: 'suite-smoke' }
    });
    expect(noResult.statusCode).toBe(400);
  });
});
