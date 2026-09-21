import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12c batch 6 b-1 wiring: the construction-runs REST surface over HTTP —
 * legacy paths, 202 start with idempotent replay, admin-gated writes,
 * detail assembly (source + resolution items + inspection) and the bounded
 * 503 on the output stream until batch b-2 ships a reader. Domain semantics
 * live in tests/agent-platform-construction.test.ts; this file proves wiring.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: 'support-bot', name: 'Support Bot' },
  instructions: { system: 'You help users.' },
  graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
  triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
};

describe('agent construction wiring without a database', () => {
  it('leaves routes unregistered', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect(
      (await built.app.inject({ url: '/api/v1/agents/construction-runs/detail?agentId=x&runId=y' }))
        .statusCode
    ).toBe(404);
    expect(
      (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/agents/construction-runs/list?agentId=x'
        })
      ).statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent construction wiring (PostgreSQL)', () => {
  async function appWithConstruction(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
    adminCookie: () => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      await setup.query(
        `TRUNCATE agent_installation_configurations, agent_evidence, agent_candidate_configuration_resolutions, plugin_resolutions, plugin_provider_revisions, plugin_definitions,
       agent_candidate_artifacts, agent_construction_artifacts,
         agent_artifact_revisions, agent_candidate_sources,
         agent_construction_step_evidence, agent_construction_resolution_items,
         agent_construction_outputs, agent_construction_inputs,
         agent_construction_runs, agent_source_snapshots,
         agent_installations, agent_release_revocations, agent_releases,
         agent_admission_decisions, agent_candidates, agent_revisions,
         agent_editor_documents, agent_drafts, agent_runtime_package_drafts, agents`
      );
    } finally {
      await setup.end();
    }
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'author@example.com',
      displayName: 'Author',
      password: 'author-password-1'
    });
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });
    // Round 23: mirror the injected subjects into the PG directory the
    // authorization plane inside buildApp reads.
    await mirrorDirectorySubjects(fileConfig.database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const loginCookie = async (email: string, password: string): Promise<string> => {
      const login = await identity.login({ email, password, ip: null, userAgent: null });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return {
      server: built.app,
      cookie: () => loginCookie('author@example.com', 'author-password-1'),
      adminCookie: () => loginCookie('admin@example.com', 'admin-password-1')
    };
  }

  async function createAgent(server: FastifyInstance, session: string): Promise<string> {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { cookie: session },
      payload: { name: 'Support Bot', spec: SPEC }
    });
    expect(created.statusCode).toBe(201);
    return (created.json() as { id: string }).id;
  }

  it('starts a native construction (202), lists and details it', async () => {
    const { server, adminCookie } = await appWithConstruction();
    const admin = await adminCookie();
    const agentId = await createAgent(server, admin);

    const started = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/construction-runs?agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: admin },
      payload: {
        expectedDraftVersion: 1,
        idempotencyKey: 'wire-1',
        source: { kind: 'native', version: 'native/v1', native: {} }
      }
    });
    expect(started.statusCode).toBe(202);
    const run = started.json() as {
      id: string;
      agentId: string;
      status: string;
      diagnosticCodes: string[];
      resolutionItems: unknown[];
      version: number;
    };
    expect(run.agentId).toBe(agentId);
    expect(run.diagnosticCodes).toEqual([]);

    // Idempotent replay returns the same run.
    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/construction-runs?agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: admin },
      payload: {
        expectedDraftVersion: 1,
        idempotencyKey: 'wire-1',
        source: { kind: 'native', version: 'native/v1', native: {} }
      }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(run.id);

    const listed = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/construction-runs/list?limit=10&agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: admin }
    });
    expect(listed.statusCode).toBe(200);
    const summaries = listed.json() as Array<{ id: string; sourceKind: string }>;
    expect(summaries.map((summary) => summary.id)).toContain(run.id);
    expect(summaries[0]?.sourceKind).toBe('native');

    const detail = await server.inject({
      url: `/api/v1/agents/construction-runs/detail?agentId=${encodeURIComponent(agentId)}&runId=${run.id}`,
      headers: { cookie: admin }
    });
    expect(detail.statusCode).toBe(200);
    const assembled = detail.json() as {
      id: string;
      status: string;
      source?: { kind: string; version: string };
      resolutionItems: unknown[];
    };
    expect(assembled.id).toBe(run.id);
    expect(assembled.source?.kind).toBe('native');
    // The in-process coordinator runs the native chain asynchronously; poll the
    // detail read until the run settles out of the transient pipeline states.
    const detailUrl = `/api/v1/agents/construction-runs/detail?agentId=${encodeURIComponent(agentId)}&runId=${run.id}`;
    let settled = assembled.status;
    const deadline = Date.now() + 10_000;
    while (
      ![
        'candidate_ready',
        'succeeded',
        'needs_resolution',
        'blocked',
        'cancelled',
        'failed_permanent'
      ].includes(settled) &&
      Date.now() < deadline
    ) {
      await new Promise((resolveWait) => setTimeout(resolveWait, 50));
      const poll = await server.inject({ url: detailUrl, headers: { cookie: admin } });
      settled = (poll.json() as { status: string }).status;
    }
    // The in-process coordinator runs the native chain to its settled state.
    expect(['succeeded', 'candidate_ready']).toContain(settled);

    const output = await server.inject({
      url: `/api/v1/agents/construction-runs/output?agentId=${encodeURIComponent(agentId)}&runId=${run.id}&after=0`,
      headers: { cookie: admin }
    });
    expect(output.statusCode).toBe(503);
    expect((output.json() as { error: { code: string } }).error.code).toBe(
      'construction_output_unavailable'
    );
  });

  it('serves the OCI Studio snapshot projection and bounded diagnostics', async () => {
    const { server, cookie } = await appWithConstruction();
    const member = await cookie();
    const agentId = await createAgent(server, member);

    const snapshot = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/oci-studio-snapshot?agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: member }
    });
    expect(snapshot.statusCode).toBe(200);
    const view = snapshot.json() as {
      agentId: string;
      version: string;
      stages: Array<{ key: string; status: string; reasonCode: string }>;
    };
    expect(view.agentId).toBe(agentId);
    expect(view.version).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(view.stages.map((stage) => stage.key)).toEqual([
      'source',
      'preparation',
      'plugins',
      'validation',
      'activation',
      'operations'
    ]);
    // b-3 runtime package draft is not persisted: the source stage is
    // fail-closed on the legacy branch.
    expect(view.stages[0]).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'runtime_package_draft_not_persisted'
    });

    const missing = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/oci-studio-snapshot?agentId=missing',
      headers: { cookie: member }
    });
    expect(missing.statusCode).toBe(404);

    const diagnostics = await server.inject({
      method: 'POST',
      url: '/api/v1/build-environment/diagnostics',
      headers: { cookie: member },
      payload: {}
    });
    expect(diagnostics.statusCode).toBe(503);
    expect((diagnostics.json() as { error: { code: string } }).error.code).toBe(
      'build_environment_diagnostics_unavailable'
    );
  });

  it('gates construction writes to tenant admins', async () => {
    const { server, cookie } = await appWithConstruction();
    const member = await cookie();
    const agentId = await createAgent(server, member);
    const denied = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/construction-runs?agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: member },
      payload: {
        expectedDraftVersion: 1,
        idempotencyKey: 'wire-2',
        source: { kind: 'native', version: 'native/v1', native: {} }
      }
    });
    expect(denied.statusCode).toBe(403);
    expect((denied.json() as { error: { code: string } }).error.code).toBe(
      'construction_unauthorized'
    );
  });

  it('maps a stale draft version to 409', async () => {
    const { server, adminCookie } = await appWithConstruction();
    const admin = await adminCookie();
    const agentId = await createAgent(server, admin);
    const stale = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/construction-runs?agentId=${encodeURIComponent(agentId)}`,
      headers: { cookie: admin },
      payload: {
        expectedDraftVersion: 42,
        idempotencyKey: 'wire-3',
        source: { kind: 'native', version: 'native/v1', native: {} }
      }
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as { error: { code: string } }).error.code).toBe(
      'construction_draft_version_conflict'
    );
  });
});
