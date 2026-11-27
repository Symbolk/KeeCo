import { accountWorld } from './helpers/account-world.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema } from '@keeco/config';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12b batch 2 wiring: the admission/release REST surface over HTTP — legacy
 * paths, idempotent publish/revoke, server-evaluated decisions minting revisions, and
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
  graph: { nodes: [], controlEdges: [] },
  executionRequirements: {
    deploymentTarget: 'platform',
    sandboxProvider: '',
    networkPolicy: 'isolated'
  },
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

const databaseConfig = resolve(
  process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
);
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent lifecycle wiring (PostgreSQL)', () => {
  async function appWithLifecycle(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
  }> {
    const { app, accounts, config } = await accountWorld(cleanup, 'agent_api');
    const built = { app };
    const registered = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'publisher@example.com',
        password: 'publisher-password-1'
      }
    });
    expect(registered.statusCode, registered.body).toBe(201);

    const cookie = async (): Promise<string> => {
      const login = await accounts.login({
        email: 'publisher@example.com',
        password: 'publisher-password-1',
        ip: null,
        userAgent: null
      });
      if (!login) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.token}`;
    };
    return { server: built.app, cookie };
  }

  async function approvedAgent(server: FastifyInstance, session: string) {
    const created = await server.inject({
      method: 'POST',
      url: '/api/v1/agents',
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { name: 'Support Bot', spec: SPEC }
    });
    const agentId = (created.json() as { id: string }).id;
    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/build?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { expectedDraftVersion: 1 }
    });
    expect(candidate.statusCode).toBe(201);
    const candidateId = candidate.json().candidate.id as string;
    const decision = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: {}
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
      headers: { cookie: session, origin: 'http://localhost' }
    });
    expect((admission.json() as { status: string }).status).toBe('approved');

    const release = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { revisionId, channel: 'stable', releaseNotes: 'first', rolloutConstraints: [] }
    });
    expect(release.statusCode).toBe(201);
    const releaseId = (release.json() as { id: string }).id;

    // Publish replay: same revision + channel returns the same release row.
    const replay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { revisionId, channel: 'stable', releaseNotes: 'first', rolloutConstraints: [] }
    });
    expect(replay.statusCode).toBe(200);
    expect((replay.json() as { id: string }).id).toBe(releaseId);

    const installed = await server.inject({
      method: 'POST',
      url: '/api/v1/agent-installations',
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { agentId, releaseId }
    });
    expect(installed.statusCode).toBe(201);
    expect((installed.json() as { status: string }).status).toBe('installed');

    const resolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' }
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
      headers: { cookie: session, origin: 'http://localhost' }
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
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { name: 'Bot', spec: SPEC }
    });
    const agentId = (created.json() as { id: string }).id;

    // Candidate without suites → 400.
    const noSuites = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { requiredSuites: [] }
    });
    expect(noSuites.statusCode).toBe(400);

    const candidate = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { requiredSuites: ['suite-smoke'] }
    });
    const candidateId = (candidate.json() as { id: string }).id;

    // Pending candidate: admission status reads pending; publishing an
    // author-pinned revision (no admission provenance) → 422.
    const admission = await server.inject({
      url: `/api/v1/agents/candidates/admission?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session, origin: 'http://localhost' }
    });
    expect((admission.json() as { status: string }).status).toBe('pending');

    const pinned = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/revisions/pin',
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { agentId }
    });
    const pinnedId = (pinned.json() as { id: string }).id;
    const blocked = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { revisionId: pinnedId, channel: 'stable', releaseNotes: '', rolloutConstraints: [] }
    });
    expect(blocked.statusCode).toBe(422);
    expect((blocked.json() as { error: { code: string } }).error.code).toBe(
      'agent_approval_required'
    );

    // Client-declared decisions are rejected; revocation has a dedicated server-controlled operation.
    const badRevoke = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { outcome: 'revoked', ...DECISION_BODY }
    });
    expect(badRevoke.statusCode).toBe(400);
    expect((badRevoke.json() as { error: { code: string } }).error.code).toBe('agent_invalid');

    // No live release yet: resolution fails closed.
    const unresolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' }
    });
    expect(unresolved.statusCode).toBe(404);
    expect((unresolved.json() as { error: { code: string } }).error.code).toBe(
      'agent_release_not_found'
    );
  });

  it('revokes an exact approval through the server operation and reevaluates for a new approval', async () => {
    const { server, cookie } = await appWithLifecycle();
    const session = await cookie();
    const { agentId, candidateId, decisionId, revisionId } = await approvedAgent(server, session);
    const headers = { cookie: session, origin: 'http://localhost' };
    const revoked = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions/revocations?agentId=${agentId}&candidateId=${candidateId}&decisionId=${decisionId}`,
      headers,
      payload: {}
    });
    expect(revoked.statusCode, revoked.body).toBe(201);
    expect(revoked.json().decision).toMatchObject({
      outcome: 'revoked',
      supersedesDecisionId: decisionId
    });
    const again = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/admission-decisions?agentId=${agentId}&candidateId=${candidateId}`,
      headers,
      payload: {}
    });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json().decision.outcome).toBe('approved');
    expect(again.json().revision.id).not.toBe(revisionId);
    const old = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers,
      payload: { revisionId, channel: 'stable' }
    });
    expect(old.statusCode, old.body).toBe(422);
    expect(old.json().error.code).toBe('agent_approval_revoked');
  });

  it('revocation of the release closes install and resolution, idempotently', async () => {
    const { server, cookie } = await appWithLifecycle();
    const session = await cookie();
    const { agentId, revisionId } = await approvedAgent(server, session);
    const enterpriseWithoutManagement = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { revisionId, channel: 'stable', publicationTarget: 'enterprise' }
    });
    expect(enterpriseWithoutManagement.statusCode, enterpriseWithoutManagement.body).toBe(403);
    const release = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { revisionId, channel: 'stable', releaseNotes: '', rolloutConstraints: [] }
    });
    const releaseId = (release.json() as { id: string }).id;
    const readHistory = () =>
      server.inject({
        url: `/api/v1/agents/releases?agentId=${agentId}`,
        headers: { cookie: session }
      });
    const history = await readHistory();
    expect(history.statusCode, history.body).toBe(200);
    expect(history.json()).toEqual([
      expect.objectContaining({ id: releaseId, canRevoke: true, revokedAt: null })
    ]);
    const readDirectory = async () => {
      const result = await server.inject({ url: '/api/v1/agents', headers: { cookie: session } });
      expect(result.statusCode, result.body).toBe(200);
      return (result.json() as Array<{ id: string }>).find((entry) => entry.id === agentId);
    };
    expect(await readDirectory()).toMatchObject({
      releaseStatus: 'stable',
      publishedAt: expect.any(String)
    });

    const revoked = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases/revocations?agentId=${agentId}&releaseId=${releaseId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { reasonCode: 'security-hold', idempotencyKey: 'rvk-1' }
    });
    expect(revoked.statusCode).toBe(201);
    const revocationId = (revoked.json() as { id: string }).id;
    const revokedHistory = await readHistory();
    expect(revokedHistory.statusCode, revokedHistory.body).toBe(200);
    expect(revokedHistory.json()).toEqual([
      expect.objectContaining({
        id: releaseId,
        canRevoke: false,
        revokedAt: expect.any(String),
        revocationReasonCode: 'security-hold'
      })
    ]);
    expect(await readDirectory()).toMatchObject({ releaseStatus: 'revoked' });

    const revokeReplay = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/releases/revocations?agentId=${agentId}&releaseId=${releaseId}`,
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { reasonCode: 'security-hold', idempotencyKey: 'rvk-1' }
    });
    expect(revokeReplay.statusCode).toBe(200);
    expect((revokeReplay.json() as { id: string }).id).toBe(revocationId);

    const install = await server.inject({
      method: 'POST',
      url: '/api/v1/agent-installations',
      headers: { cookie: session, origin: 'http://localhost' },
      payload: { agentId, releaseId }
    });
    expect(install.statusCode).toBe(422);
    expect((install.json() as { error: { code: string } }).error.code).toBe(
      'agent_release_revoked'
    );

    const resolved = await server.inject({
      url: `/api/v1/agents/published-config?agentId=${agentId}`,
      headers: { cookie: session, origin: 'http://localhost' }
    });
    expect(resolved.statusCode).toBe(404);
  });
});
