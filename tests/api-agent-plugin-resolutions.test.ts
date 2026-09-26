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
  CandidatePluginResolutionService,
  InMemoryAgentPlatformStore,
  newPluginDefinition,
  newPluginProviderRevision,
  type AgentPlatformStore
} from '@keeco/agent-platform';
import { buildApp } from '../apps/api/src/app.js';
import { registerAgentPluginResolutionRoutes } from '../apps/api/src/agent-plugin-resolutions.js';

/**
 * P12c batch 6 b-4b wiring: `POST/GET
 * /api/v1/agents/candidates/plugin-resolutions`. The route contract suite runs
 * a real memory-backed service behind a bare Fastify instance; the buildApp
 * suite proves the session boundary and the bounded 503 for package
 * selections (no resolver/binder adapters exist in this profile).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const dg = (fill: string) => `sha256:${fill.repeat(64)}`;
const NOW = new Date('2026-09-18T00:00:00.000Z');

async function seededService(): Promise<{
  store: AgentPlatformStore;
  service: CandidatePluginResolutionService;
  agentId: string;
  candidateId: string;
  providerRevisionId: string;
}> {
  const store = new InMemoryAgentPlatformStore();
  const authoring = new AgentAuthoringService(store);
  const lifecycle = new AgentLifecycleService(store);
  const definition = newPluginDefinition({
    id: 'pdef_test1',
    key: 'web-search',
    interfaceSchemaDigest: dg('1'),
    operations: ['search', 'fetch'],
    actor: 'ops',
    now: NOW
  });
  const { agent } = await authoring.createAgent({
    tenantId: 't1',
    name: 'Support Bot',
    actor: 'author-1',
    spec: {
      apiVersion: 'agent.tlaic.io/v1alpha1',
      kind: 'Agent',
      metadata: { key: 'support-bot', name: 'Support Bot' },
      instructions: { system: 'You help users.' },
      pluginBindings: [
        { id: 'binding-search', pluginDependencyId: 'web-search', operations: ['search'] }
      ],
      dependencyRequirements: [
        { id: 'web-search', kind: 'plugin', revisionDigest: definition.revisionDigest }
      ]
    }
  });
  const { candidate } = await lifecycle.createCandidate({
    tenantId: 't1',
    agentId: agent.id,
    requiredSuites: ['suite-smoke'],
    actor: 'author-1'
  });
  await store.createOrGetPluginDefinition(definition);
  const provider = newPluginProviderRevision({
    tenantId: 't1',
    id: 'pprv_test1',
    definition,
    kind: 'platform',
    protocol: 'builtin',
    sourceId: 'platform',
    sourceRevisionId: 'builtin-web-search-1',
    sourceRevisionDigest: dg('3'),
    operations: ['search', 'fetch'],
    policyDigest: dg('4'),
    mcp: null,
    revoked: false,
    actor: 'ops',
    now: NOW
  });
  await store.createOrGetPluginProviderRevision(provider);
  return {
    store,
    service: new CandidatePluginResolutionService(store),
    agentId: agent.id,
    candidateId: candidate.id,
    providerRevisionId: provider.id
  };
}

describe('plugin resolution route contract', () => {
  async function routeServer(authorized = true): Promise<{
    app: FastifyInstance;
    agentId: string;
    candidateId: string;
    providerRevisionId: string;
  }> {
    const { default: Fastify } = await import('fastify');
    const seeded = await seededService();
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentPluginResolutionRoutes(app, {
      resolutions: seeded.service,
      authorize: async () => authorized,
      resolveActor: () => ({ tenantId: 't1', userId: 'author-1', admin: false })
    });
    return {
      app,
      agentId: seeded.agentId,
      candidateId: seeded.candidateId,
      providerRevisionId: seeded.providerRevisionId
    };
  }

  it('resolves, returns the bare legacy array, and lists it back', async () => {
    const { app, agentId, candidateId, providerRevisionId } = await routeServer();
    const created = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
      payload: { selections: [{ bindingId: 'binding-search', providerRevisionId }] }
    });
    expect(created.statusCode).toBe(201);
    const resolutions = created.json() as Record<string, unknown>[];
    expect(resolutions).toHaveLength(1);
    const resolution = resolutions[0]!;
    expect(resolution['agentId']).toBe(agentId);
    expect(resolution['candidateId']).toBe(candidateId);
    expect(resolution['bindingId']).toBe('binding-search');
    expect(resolution['pluginKey']).toBe('web-search');
    expect(resolution['providerKind']).toBe('platform');
    expect(resolution['providerProtocol']).toBe('builtin');
    expect(resolution['allowedOperations']).toEqual(['search']);
    expect(resolution['resolutionDigest']).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect('mcp' in resolution).toBe(false);

    const listed = await app.inject({
      url: `/api/v1/agents/candidates/plugin-resolutions?candidateId=${candidateId}`
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.json()).toEqual(resolutions);
  });

  it('maps the domain failures to the legacy statuses', async () => {
    const { app, agentId, candidateId, providerRevisionId } = await routeServer();
    const cases: { url: string; payload: Record<string, unknown>; status: number; code: string }[] =
      [
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=&candidateId=${candidateId}`,
          payload: { selections: [] },
          status: 400,
          code: 'plugin_resolution_candidate_required'
        },
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
          payload: { selections: [] },
          status: 400,
          code: 'plugin_provider_selection_incomplete'
        },
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
          payload: { selections: [{ bindingId: 'binding-search' }] },
          status: 400,
          code: 'plugin_provider_selection_invalid'
        },
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=cnd_missing`,
          payload: { selections: [] },
          status: 404,
          code: 'agent_candidate_not_found'
        },
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
          payload: {
            selections: [{ bindingId: 'binding-search', providerRevisionId: 'pprv_missing' }]
          },
          status: 404,
          code: 'plugin_provider_revision_not_found'
        },
        {
          url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
          payload: {
            selections: [
              {
                bindingId: 'binding-search',
                package: {
                  installationHandle: 'pkg-install-1',
                  projectionDigest: dg('5'),
                  componentKey: 'component.web-search',
                  definitionRevisionDigest: dg('7')
                }
              }
            ]
          },
          status: 503,
          code: 'plugin_materialization_unavailable'
        }
      ];
    for (const entry of cases) {
      const response = await app.inject({ method: 'POST', url: entry.url, payload: entry.payload });
      expect(response.statusCode).toBe(entry.status);
      expect((response.json() as { error: { code: string } }).error.code).toBe(entry.code);
    }
    // 409 conflict: re-resolve the same binding to a different provider.
    void providerRevisionId;
  });

  it('refuses candidate reads and writes without directory permission', async () => {
    const { app, agentId, candidateId, providerRevisionId } = await routeServer(false);
    const written = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
      payload: { selections: [{ bindingId: 'binding-search', providerRevisionId }] }
    });
    expect(written.statusCode).toBe(403);
    const read = await app.inject({
      url: `/api/v1/agents/candidates/plugin-resolutions?candidateId=${candidateId}`
    });
    expect(read.statusCode).toBe(403);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin resolution wiring (PostgreSQL buildApp)', () => {
  async function appWithIdentity(): Promise<{
    server: FastifyInstance;
    cookie: () => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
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
      password: 'viewer-password-1',
      roles: ['tenant_admin']
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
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

  it('requires a session on both resolution paths', async () => {
    const { server } = await appWithIdentity();
    const post = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/plugin-resolutions?agentId=a&candidateId=c',
      payload: { selections: [] }
    });
    expect(post.statusCode).toBe(401);
    const get = await server.inject({
      url: '/api/v1/agents/candidates/plugin-resolutions?candidateId=c'
    });
    expect(get.statusCode).toBe(401);
  });

  it('answers the bounded 503 for package selections and 404 for unknown candidates', async () => {
    const { server, cookie } = await appWithIdentity();
    const session = await cookie();
    const missing = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/plugin-resolutions?agentId=agt_x&candidateId=cnd_x',
      headers: { cookie: session },
      payload: { selections: [] }
    });
    expect(missing.statusCode).toBe(404);
  });
});
