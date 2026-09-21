import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12b batch 2 wiring: the admission/release REST surface over HTTP — legacy
 * paths, idempotent publish/revoke, attested decisions minting revisions, and
 * the fail-closed published-config resolution. Domain semantics live in
 * tests/agent-platform-lifecycle.test.ts; this file proves the wiring.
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

const DECISION_BODY = {
  evidenceSetDigest: `sha256:${'e'.repeat(64)}`,
  waiverSetDigest: `sha256:${'0'.repeat(64)}`,
  policyRevision: 'policy/2026-09',
  attestationKeyId: 'key-2026-09',
  attestation: 'ATTESTED-BY-OPERATOR'
};

describe('agent lifecycle wiring without a database', () => {
  it('leaves routes unregistered', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/agents/releases?agentId=x' })).statusCode).toBe(
      404
    );
    expect((await built.app.inject({ url: '/api/v1/agent-installations' })).statusCode).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent lifecycle wiring (PostgreSQL)', () => {
  async function appWithLifecycle(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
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
       agent_construction_runs, agent_source_snapshots, agent_installations, agent_release_revocations, agent_releases,
         agent_admission_decisions, agent_candidates, agent_revisions,
         agent_editor_documents, agent_drafts, agent_runtime_package_drafts, agents`
      );
    } finally {
      await setup.end();
    }
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'publisher@example.com',
      displayName: 'Publisher',
      password: 'publisher-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const cookie = async (): Promise<string> => {
      const login = await identity.login({
        email: 'publisher@example.com',
        password: 'publisher-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return { server: built.app, cookie };
  }

  async function approvedAgent(server: FastifyInstance, session: string) {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { cookie: session },
      payload: { name: 'Support Bot', spec: SPEC }
    });
    const agentId = (created.json() as { id: string }).id;
    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { requiredSuites: ['suite-smoke'] }
    });
    expect(candidate.statusCode).toBe(201);
    const candidateId = (candidate.json() as { id: string }).id;
    const decision = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session },
      payload: { outcome: 'approved', ...DECISION_BODY }
    });
    expect(decision.statusCode).toBe(201);
    const body = decision.json() as {
      decision: { id: string };
      revision?: { id: string };
    };
    if (!body.revision) throw new Error('approval must mint a revision');
    return { agentId, candidateId, decisionId: body.decision.id, revisionId: body.revision.id };
  }

  it('runs the full admission → release → install → resolve chain over HTTP', async () => {
    const { server, cookie } = await appWithLifecycle();
    const session = await cookie();
    const { agentId, candidateId, revisionId } = await approvedAgent(server, session);

    const admission = await server.inject({
      url: `/api/v1/agents/candidates/admission?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session }
    });
    expect((admission.json() as { status: string }).status).toBe('approved');

    const release = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { revisionId, channel: 'stable', releaseNotes: 'first', rolloutConstraints: [] }
    });
    expect(release.statusCode).toBe(201);
    const releaseId = (release.json() as { id: string }).id;

    // Publish replay: same revision + channel returns the same release row.
    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { revisionId, channel: 'stable', releaseNotes: 'first', rolloutConstraints: [] }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(releaseId);

    const installed = await server.inject({
      method: 'POST',
      url: '/api/v1/agent-installations',
      headers: { cookie: session },
      payload: { agentId, releaseId }
    });
    expect(installed.statusCode).toBe(201);
    expect((installed.json() as { status: string }).status).toBe('installed');

    const resolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session }
    });
    expect(resolved.statusCode).toBe(200);
    const config = resolved.json() as {
      release: { id: string };
      canonicalSpec: { metadata: { name: string } };
    };
    expect(config.release.id).toBe(releaseId);
    expect(config.canonicalSpec.metadata.name).toBe('Support Bot');

    const uninstall = await server.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/uninstall?agentId=${agentId}`,
      headers: { cookie: session }
    });
    expect(uninstall.statusCode).toBe(200);
    expect((uninstall.json() as { status: string }).status).toBe('uninstalled');
  });

  it('maps admission/release failures to the contract status codes', async () => {
    const { server, cookie } = await appWithLifecycle();
    const session = await cookie();

    // Anonymous callers are rejected on both families.
    expect((await server.inject({ url: '/api/v1/agents/releases?agentId=x' })).statusCode).toBe(
      401
    );
    expect((await server.inject({ url: '/api/v1/agent-installations' })).statusCode).toBe(401);

    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { cookie: session },
      payload: { name: 'Bot', spec: SPEC }
    });
    const agentId = (created.json() as { id: string }).id;

    // Candidate without suites → 400.
    const noSuites = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { requiredSuites: [] }
    });
    expect(noSuites.statusCode).toBe(400);

    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { requiredSuites: ['suite-smoke'] }
    });
    const candidateId = (candidate.json() as { id: string }).id;

    // Pending candidate: admission status reads pending; publishing an
    // author-pinned revision (no admission provenance) → 422.
    const admission = await server.inject({
      url: `/api/v1/agents/candidates/admission?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session }
    });
    expect((admission.json() as { status: string }).status).toBe('pending');

    const pinned = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/revisions/pin',
      headers: { cookie: session },
      payload: { agentId }
    });
    const pinnedId = (pinned.json() as { id: string }).id;
    const blocked = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { revisionId: pinnedId, channel: 'stable', releaseNotes: '', rolloutConstraints: [] }
    });
    expect(blocked.statusCode).toBe(422);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe(
      'agent_approval_required'
    );

    // Revocation without superseding an approval → 422.
    const badRevoke = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session },
      payload: { outcome: 'revoked', ...DECISION_BODY }
    });
    expect(badRevoke.statusCode).toBe(422);
    expect((badRevoke.json() as { error: { code: string } }).error.code).toBe(
      'agent_approval_required'
    );

    // No live release yet: resolution fails closed.
    const unresolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session }
    });
    expect(unresolved.statusCode).toBe(404);
    expect((unresolved.json() as { error: { code: string } }).error.code).toBe(
      'agent_release_not_found'
    );
  });

  it('revocation of the release closes install and resolution, idempotently', async () => {
    const { server, cookie } = await appWithLifecycle();
    const session = await cookie();
    const { agentId, revisionId } = await approvedAgent(server, session);
    const release = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session },
      payload: { revisionId, channel: 'stable', releaseNotes: '', rolloutConstraints: [] }
    });
    const releaseId = (release.json() as { id: string }).id;

    const revoked = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases/revocations?agentId=${agentId}&releaseId=${releaseId}`,
      headers: { cookie: session },
      payload: { reasonCode: 'security-hold', idempotencyKey: 'rvk-1' }
    });
    expect(revoked.statusCode).toBe(201);
    const revocationId = (revoked.json() as { id: string }).id;

    const revokeReplay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases/revocations?agentId=${agentId}&releaseId=${releaseId}`,
      headers: { cookie: session },
      payload: { reasonCode: 'security-hold', idempotencyKey: 'rvk-1' }
    });
    expect(revokeReplay.statusCode).toBe(200);
    expect((revokeReplay.json() as { id: string }).id).toBe(revocationId);

    const install = await server.inject({
      method: 'POST',
      url: '/api/v1/agent-installations',
      headers: { cookie: session },
      payload: { agentId, releaseId }
    });
    expect(install.statusCode).toBe(422);
    expect((install.json() as { error: { code: string } }).error.code).toBe(
      'agent_release_revoked'
    );

    const resolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session }
    });
    expect(resolved.statusCode).toBe(404);
  });
});
