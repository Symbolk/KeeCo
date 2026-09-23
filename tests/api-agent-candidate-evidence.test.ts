import { randomBytes } from 'node:crypto';
import { createPool, migrate } from '@keeco/storage';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import {
  AgentAuthoringService,
  AgentLifecycleService,
  CandidateEvidenceService,
  InMemoryAgentPlatformStore
} from '@keeco/agent-platform';
import { buildApp } from '../apps/api/src/app.js';
import { registerAgentCandidateEvidenceRoutes } from '../apps/api/src/agent-candidate-evidence.js';

/**
 * P12c batch 6 b-4d wiring: `GET /api/v1/agents/candidates/evidence`. The
 * route contract suite runs a real memory-backed service behind a bare
 * Fastify instance (evidence recorded through the service write path); the
 * buildApp suite proves the session boundary and the empty-list answer.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const dg = (fill: string) => `sha256:${fill.repeat(64)}`;

async function seededService(): Promise<{
  service: CandidateEvidenceService;
  agentId: string;
  candidateId: string;
}> {
  const store = new InMemoryAgentPlatformStore();
  const authoring = new AgentAuthoringService(store);
  const lifecycle = new AgentLifecycleService(store);
  const { agent } = await authoring.createAgent({
    tenantId: 't1',
    name: 'Support Bot',
    actor: 'author-1',
    spec: {
      apiVersion: 'agent.tlaic.io/v1alpha1',
      kind: 'Agent',
      metadata: { key: 'support-bot', name: 'Support Bot' },
      instructions: { system: 'You help users.' }
    }
  });
  const { candidate } = await lifecycle.createCandidate({
    tenantId: 't1',
    agentId: agent.id,
    requiredSuites: ['suite-smoke'],
    actor: 'author-1'
  });
  const service = new CandidateEvidenceService(store);
  await service.recordEvidence(
    { tenantId: 't1', userId: 'author-1' },
    { id: 'agent-lifecycle-validator-v1', allowedSuites: ['suite-smoke'] },
    {
      agentId: agent.id,
      candidateId: candidate.id,
      suite: 'suite-smoke',
      environmentFingerprint: dg('a'),
      policyRevision: 'policy/2026-09',
      result: 'failed',
      payloadDigest: dg('b'),
      findings: [
        {
          code: 'WorkflowStatic.InvalidEdge',
          path: '/nodes/n1/outputs/out',
          nodeId: 'n1',
          port: 'out',
          expressionPath: '',
          expected: 'connected output',
          actual: 'dangling',
          message: 'Output port is not connected.'
        }
      ]
    }
  );
  return { service, agentId: agent.id, candidateId: candidate.id };
}

describe('candidate evidence route contract', () => {
  async function routeServer(): Promise<{
    app: FastifyInstance;
    agentId: string;
    candidateId: string;
  }> {
    const { default: Fastify } = await import('fastify');
    const seeded = await seededService();
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentCandidateEvidenceRoutes(app, {
      evidence: seeded.service,
      resolveActor: () => ({ tenantId: 't1', userId: 'author-1', admin: false })
    });
    return { app, agentId: seeded.agentId, candidateId: seeded.candidateId };
  }

  it('lists the bare legacy ValidationEvidence array with the wire shape', async () => {
    const { app, agentId, candidateId } = await routeServer();
    const response = await app.inject({
      url: `/api/v1/agents/candidates/evidence?agentId=${agentId}&candidateId=${candidateId}`
    });
    expect(response.statusCode).toBe(200);
    const values = response.json() as Record<string, unknown>[];
    expect(values).toHaveLength(1);
    const evidence = values[0]!;
    expect(evidence['id']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(evidence['agentId']).toBe(agentId);
    expect(evidence['candidateId']).toBe(candidateId);
    expect(evidence['suite']).toBe('suite-smoke');
    expect(evidence['executor']).toBe('agent-lifecycle-validator-v1');
    expect(evidence['result']).toBe('failed');
    expect(evidence['reasonCodes']).toEqual(['WorkflowStatic.InvalidEdge']);
    expect(evidence['evidenceDigest']).toMatch(/^sha256:[0-9a-f]{64}$/);
    const findings = evidence['findings'] as Record<string, unknown>[];
    expect(findings[0]).toEqual({
      code: 'WorkflowStatic.InvalidEdge',
      path: '/nodes/n1/outputs/out',
      nodeId: 'n1',
      port: 'out',
      expressionPath: '',
      expected: 'connected output',
      actual: 'dangling',
      message: 'Output port is not connected.'
    });
    expect('expiresAt' in evidence).toBe(false);
    expect(typeof evidence['createdAt']).toBe('string');
    expect(typeof evidence['createdBy']).toBe('string');
  });

  it('answers an empty list for unknown candidates', async () => {
    const { app, agentId } = await routeServer();
    const response = await app.inject({
      url: `/api/v1/agents/candidates/evidence?agentId=${agentId}&candidateId=cnd_missing`
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([]);
  });

  it('does not fall back to operator evidence when the server controller is absent', async () => {
    const { app, agentId, candidateId } = await routeServer();
    const url = `/api/v1/agents/candidates/validations?agentId=${agentId}&candidateId=${candidateId}`;
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(503);
    expect(
      (await app.inject({ method: 'POST', url, payload: { suite: 'policy', result: 'passed' } }))
        .statusCode
    ).toBe(400);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('candidate evidence wiring (PostgreSQL buildApp)', () => {
  async function appWithIdentity(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const database = {
      ...fileConfig.database,
      schema: `api_evidence_${randomBytes(8).toString('hex')}`
    };
    const setup = createPool(database, () => {});
    cleanup.push(async () => {
      try {
        await setup.query(`DROP SCHEMA IF EXISTS "${database.schema}" CASCADE`);
      } finally {
        await setup.end();
      }
    });
    await migrate(setup, resolve('migrations'), database.schema);
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'viewer@example.com',
      displayName: 'Viewer',
      password: 'viewer-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database
    });
    await mirrorDirectorySubjects(database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    return {
      server: built.app,
      cookie: async () => {
        const login = await identity.login({
          email: 'viewer@example.com',
          password: 'viewer-password-1',
          ip: null,
          userAgent: null
        });
        if (!login.ok) throw new Error('test login failed');
        return `${config.identity.cookieName}=${login.sessionToken}`;
      }
    };
  }

  it('requires a session and answers the empty list for unknown candidates', async () => {
    const { server, cookie } = await appWithIdentity();
    const unauthenticated = await server.inject({
      url: '/api/v1/agents/candidates/evidence?agentId=a&candidateId=c'
    });
    expect(unauthenticated.statusCode).toBe(401);
    const session = await cookie();
    const listed = await server.inject({
      url: '/api/v1/agents/candidates/evidence?agentId=agt_x&candidateId=cnd_x',
      headers: { cookie: session }
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual([]);
  });
});
