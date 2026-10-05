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
  CandidateConfigurationService,
  InMemoryAgentPlatformStore,
  newCandidateArtifactBinding,
  newPluginDefinition,
  newPluginProviderRevision,
  newPluginResolution,
  type AgentPlatformStore,
  type DependencyRevisionResolver,
  type ModelRevisionResolver
} from '@keeco/agent-platform';
import { buildApp } from '../apps/api/src/app.js';
import { registerAgentCandidateConfigurationRoutes } from '../apps/api/src/agent-candidate-configuration.js';

/**
 * P12c batch 6 b-4c wiring: `POST /api/v1/agents/candidates/configuration-resolution`
 * and `POST /api/v1/agents/candidates/configuration-resolution/detail`. The
 * route contract suite runs a real memory-backed service (stub resolver
 * ports) behind a bare Fastify instance; the buildApp suite proves the
 * session boundary and the bounded 503 when no resolver adapters exist.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const dg = (fill: string) => `sha256:${fill.repeat(64)}`;
const NOW = new Date('2026-09-18T00:00:00.000Z');

const stubModels: ModelRevisionResolver = {
  resolveModelRevision: async (_actor, dependency) => ({
    dependencyId: dependency.id,
    modelId: 'gpt-x',
    catalogId: 'mdl_catalog_1',
    providerId: 'provider-1',
    providerRouteId: 'route-1',
    providerKey: 'openai',
    baseUrl: 'https://api.example.com',
    upstreamModelId: 'gpt-x-upstream',
    ingressProtocol: 'openai',
    upstreamProtocol: 'openai',
    routeStrategy: 'native',
    rpmLimit: 0,
    tpmLimit: 0,
    contextWindowTokens: 0,
    modelOutputTokens: 0,
    complianceTags: [],
    revisionDigest: dependency.revisionDigest,
    routeRevisionDigest: dg('f'),
    policyDigest: dg('7')
  })
};

const stubDependencies: DependencyRevisionResolver = {
  resolveDependencyRevision: async (_actor, dependency) => ({
    id: dependency.id,
    kind: dependency.kind as 'skill' | 'agent',
    revisionId: `rev-${dependency.id}`,
    revisionDigest: dependency.revisionDigest
  })
};

async function seededService(): Promise<{
  store: AgentPlatformStore;
  service: CandidateConfigurationService;
  agentId: string;
  candidateId: string;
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
  const artifactDigest = dg('a');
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
        { id: 'web-search', kind: 'plugin', revisionDigest: definition.revisionDigest },
        { id: 'chat-model', kind: 'model', revisionDigest: dg('d') },
        { id: 'package-artifact', kind: 'artifact', revisionDigest: artifactDigest },
        { id: 'helper-skill', kind: 'skill', revisionDigest: dg('e') }
      ]
    }
  });
  const { candidate } = await lifecycle.createCandidate({
    tenantId: 't1',
    agentId: agent.id,
    requiredSuites: ['suite-smoke'],
    actor: 'author-1'
  });
  const artifact = {
    id: 'arev-1',
    tenantId: 't1',
    agentId: agent.id,
    sourceKind: 'oci' as const,
    sourceRevision: artifactDigest,
    sourceDigest: artifactDigest,
    buildRequestDigest: artifactDigest,
    buildPlanDigest: artifactDigest,
    artifactReference: `registry.example.com/team/agent@${artifactDigest}`,
    artifactDigest,
    runtimeManifest: '{}',
    manifestDigest: artifactDigest,
    evidence: {
      sbom: artifactDigest,
      provenance: artifactDigest,
      signature: artifactDigest,
      vulnerability: artifactDigest,
      license: artifactDigest,
      conformance: artifactDigest
    },
    inspectionChecks: [],
    policyRevision: 'policy/2026-09',
    environmentFingerprint: dg('5'),
    builderIdentity: 'builder-1',
    revisionDigest: artifactDigest,
    createdBy: 'api-direct',
    createdAt: NOW
  };
  await store.createOrGetArtifactRevision(artifact);
  await store.insertCandidateArtifactBinding(newCandidateArtifactBinding(candidate, artifact, NOW));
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
  await store.createOrGetPluginResolution(
    newPluginResolution({
      id: 'pres_test1',
      candidate: {
        tenantId: 't1',
        agentId: agent.id,
        id: candidate.id,
        candidateDigest: candidate.candidateDigest
      },
      dependency: { id: 'web-search', kind: 'plugin', revisionDigest: definition.revisionDigest },
      binding: { id: 'binding-search', pluginDependencyId: 'web-search', operations: ['search'] },
      definition,
      provider,
      actor: 'author-1',
      now: NOW
    })
  );
  return {
    store,
    service: new CandidateConfigurationService(store, {
      models: stubModels,
      dependencies: stubDependencies
    }),
    agentId: agent.id,
    candidateId: candidate.id
  };
}

describe('candidate configuration route contract', () => {
  async function routeServer(): Promise<{
    app: FastifyInstance;
    agentId: string;
    candidateId: string;
  }> {
    const { default: Fastify } = await import('fastify');
    const seeded = await seededService();
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentCandidateConfigurationRoutes(app, {
      configurations: seeded.service,
      resolveActor: () => ({ tenantId: 't1', userId: 'author-1', admin: false })
    });
    return { app, agentId: seeded.agentId, candidateId: seeded.candidateId };
  }

  it('resolves the closure with the legacy wire trim and reads it back', async () => {
    const { app, agentId, candidateId } = await routeServer();
    const resolved = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/configuration-resolution?agentId=${agentId}&candidateId=${candidateId}`,
      payload: {}
    });
    expect(resolved.statusCode).toBe(201);
    const view = resolved.json() as Record<string, unknown>;
    expect(view['id']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(view['agentId']).toBe(agentId);
    expect(view['candidateId']).toBe(candidateId);
    expect(view['artifactRevisionId']).toBe('arev-1');
    expect(view['closureDigest']).toMatch(/^sha256:[0-9a-f]{64}$/);
    const models = view['models'] as Record<string, unknown>[];
    expect(models).toHaveLength(1);
    // Legacy mapCandidateConfiguration trims the model route internals.
    expect(models[0]).toEqual({
      dependencyId: 'chat-model',
      modelId: 'gpt-x',
      catalogId: 'mdl_catalog_1',
      providerId: 'provider-1',
      providerRouteId: 'route-1',
      ingressProtocol: 'openai',
      upstreamProtocol: 'openai',
      revisionDigest: dg('d'),
      routeRevisionDigest: dg('f'),
      policyDigest: dg('7')
    });
    const plugins = view['plugins'] as Record<string, unknown>[];
    expect(plugins).toHaveLength(1);
    expect(plugins[0]).toMatchObject({
      dependencyId: 'web-search',
      bindingId: 'binding-search',
      pluginKey: 'web-search',
      providerRevisionId: 'pprv_test1',
      providerKind: 'platform',
      providerProtocol: 'builtin',
      allowedOperations: ['search']
    });
    expect('sourceId' in plugins[0]!).toBe(false);
    expect('mcp' in plugins[0]!).toBe(false);
    expect(view['tools']).toEqual([
      {
        bindingId: 'binding-search',
        pluginResolutionDigest: (plugins[0] as Record<string, unknown>)['resolutionDigest'],
        operations: ['search']
      }
    ]);
    expect(typeof view['createdAt']).toBe('string');

    const detail = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/configuration-resolution/detail?agentId=${agentId}&candidateId=${candidateId}`,
      payload: {}
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(view);

    // Idempotent replay keeps the persisted row.
    const replay = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/configuration-resolution?agentId=${agentId}&candidateId=${candidateId}`,
      payload: {}
    });
    expect(replay.statusCode).toBe(201);
    expect((replay.json() as Record<string, unknown>)['id']).toBe(view['id']);
  });

  it('maps the domain failures to the legacy statuses', async () => {
    const { app, agentId, candidateId } = await routeServer();
    const cases: { url: string; status: number; code: string }[] = [
      {
        url: `/api/v1/agents/candidates/configuration-resolution?agentId=&candidateId=${candidateId}`,
        status: 400,
        code: 'candidate_configuration_target_invalid'
      },
      {
        url: `/api/v1/agents/candidates/configuration-resolution?agentId=${agentId}&candidateId=cnd_missing`,
        status: 404,
        code: 'agent_candidate_not_found'
      },
      {
        url: `/api/v1/agents/candidates/configuration-resolution/detail?agentId=${agentId}&candidateId=cnd_missing`,
        status: 404,
        code: 'candidate_configuration_not_found'
      },
      {
        url: `/api/v1/agents/candidates/configuration-resolution/detail?agentId=agt_other&candidateId=${candidateId}`,
        status: 404,
        code: 'candidate_configuration_not_found'
      }
    ];
    for (const entry of cases) {
      const response = await app.inject({ method: 'POST', url: entry.url, payload: {} });
      expect(response.statusCode).toBe(entry.status);
      expect((response.json() as { error: { code: string } }).error.code).toBe(entry.code);
    }
  });

  it('answers the bounded 503 when the resolver ports are absent', async () => {
    const { default: Fastify } = await import('fastify');
    const seeded = await seededService();
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentCandidateConfigurationRoutes(app, {
      configurations: new CandidateConfigurationService(seeded.store),
      resolveActor: () => ({ tenantId: 't1', userId: 'author-1', admin: false })
    });
    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/agents/candidates/configuration-resolution?agentId=${seeded.agentId}&candidateId=${seeded.candidateId}`,
      payload: {}
    });
    expect(response.statusCode).toBe(503);
    expect((response.json() as { error: { code: string } }).error.code).toBe(
      'candidate_configuration_resolvers_unavailable'
    );
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('candidate configuration wiring (PostgreSQL buildApp)', () => {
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
      password: 'viewer-password-1'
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

  it('requires a session on both configuration paths', async () => {
    const { server } = await appWithIdentity();
    const resolve_ = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/configuration-resolution?agentId=a&candidateId=c',
      payload: {}
    });
    expect(resolve_.statusCode).toBe(401);
    const detail = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/configuration-resolution/detail?agentId=a&candidateId=c',
      payload: {}
    });
    expect(detail.statusCode).toBe(401);
  });

  it('answers 404 for unknown candidates and detail rows before resolving dependencies', async () => {
    const { server, cookie } = await appWithIdentity();
    const session = await cookie();
    const resolved = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/configuration-resolution?agentId=agt_x&candidateId=cnd_x',
      headers: { cookie: session },
      payload: {}
    });
    expect(resolved.statusCode).toBe(404);
    expect((resolved.json() as { error: { code: string } }).error.code).toBe(
      'agent_candidate_not_found'
    );
    const detail = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/candidates/configuration-resolution/detail?agentId=agt_x&candidateId=cnd_x',
      headers: { cookie: session },
      payload: {}
    });
    expect(detail.statusCode).toBe(404);
    expect((detail.json() as { error: { code: string } }).error.code).toBe(
      'candidate_configuration_not_found'
    );
  });
});
