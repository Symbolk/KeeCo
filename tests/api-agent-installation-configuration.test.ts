import { recordApprovalFixture } from './helpers/approved-agent-fixture.js';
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
  InMemoryAgentPlatformStore,
  InstallationConfigurationService,
  baselinePackageManifestYaml,
  decodePackageManifest,
  newCandidateArtifactBinding,
  type ArtifactRevision
} from '@keeco/agent-platform';
import { buildApp } from '../apps/api/src/app.js';
import { registerAgentInstallationConfigurationRoutes } from '../apps/api/src/agent-installation-configuration.js';

/**
 * P12c batch 6 b-4e wiring: `GET /api/v1/agent-installations/configuration`
 * and `POST /api/v1/agent-installations/configuration/upsert`. The route
 * contract suite runs a real memory-backed service behind a bare Fastify
 * instance; the buildApp suite proves the session boundary and the 404 for an
 * unknown installation.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const dg = (fill: string) => `sha256:${fill.repeat(64)}`;
const NOW = new Date('2026-09-18T00:00:00.000Z');

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: 'support-bot', name: 'Support Bot' },
  instructions: { system: 'You help users.' },
  graph: {
    nodes: [
      {
        id: 'runtime',
        kind: 'ArtifactExecution',
        name: 'Runtime',
        config: { artifactExecution: { entrypoint: 'server' } }
      }
    ],
    controlEdges: []
  },
  triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
};

const MANIFEST = (() => {
  const base = baselinePackageManifestYaml('artifacttrace');
  if (base === null) throw new Error('baseline artifacttrace manifest missing');
  return base.replace(`sha256:${'0'.repeat(64)}`, `sha256:${'a'.repeat(64)}`);
})();
const MANIFEST_DIGEST = decodePackageManifest(MANIFEST).digest;

function makeArtifact(agentId: string): ArtifactRevision {
  const d = dg('a');
  return {
    id: 'arev-1',
    tenantId: 't1',
    agentId,
    sourceKind: 'oci',
    sourceRevision: d,
    sourceDigest: d,
    buildRequestDigest: d,
    buildPlanDigest: d,
    artifactReference: `registry.example.com/team/agent@${d}`,
    artifactDigest: d,
    runtimeManifest: MANIFEST,
    manifestDigest: MANIFEST_DIGEST,
    evidence: {
      sbom: d,
      provenance: d,
      signature: d,
      vulnerability: d,
      license: d,
      conformance: d
    },
    inspectionChecks: [],
    policyRevision: 'policy/2026-09',
    environmentFingerprint: dg('5'),
    builderIdentity: 'builder-1',
    revisionDigest: d,
    createdBy: 'api-direct',
    createdAt: NOW
  };
}

async function seededService(): Promise<{
  service: InstallationConfigurationService;
  installationId: string;
}> {
  const store = new InMemoryAgentPlatformStore();
  const authoring = new AgentAuthoringService(store);
  const lifecycle = new AgentLifecycleService(store);
  const { agent } = await authoring.createAgent({
    tenantId: 't1',
    name: 'Support Bot',
    actor: 'author-1',
    spec: SPEC
  });
  const { candidate } = await lifecycle.createCandidate({
    tenantId: 't1',
    agentId: agent.id,
    requiredSuites: ['suite-smoke'],
    actor: 'author-1'
  });
  const { revision } = await recordApprovalFixture(store, lifecycle, {
    tenantId: 't1',
    candidateId: candidate.id,
    outcome: 'approved',
    evidenceSetDigest: dg('e'),
    waiverSetDigest: dg('0'),
    policyRevision: 'policy/2026-09',
    attestationKeyId: 'key-2026-09',
    attestation: 'ATTESTED-BY-OPERATOR',
    actor: 'approver-1'
  });
  if (!revision) throw new Error('approval must mint a revision');
  const artifact = makeArtifact(agent.id);
  await store.createOrGetArtifactRevision(artifact);
  await store.insertCandidateArtifactBinding(newCandidateArtifactBinding(candidate, artifact, NOW));
  const { release } = await lifecycle.publishRelease({
    tenantId: 't1',
    agentId: agent.id,
    revisionId: revision.id,
    channel: 'stable',
    actor: 'publisher-1'
  });
  const installation = await lifecycle.install({
    tenantId: 't1',
    agentId: agent.id,
    releaseId: release.id,
    actor: 'operator-1'
  });
  return {
    service: new InstallationConfigurationService(store),
    installationId: installation.id
  };
}

describe('installation configuration route contract', () => {
  async function routeServer(): Promise<{
    app: FastifyInstance;
    installationId: string;
  }> {
    const { default: Fastify } = await import('fastify');
    const seeded = await seededService();
    const app = Fastify({ logger: false });
    cleanup.push(() => app.close());
    registerAgentInstallationConfigurationRoutes(app, {
      configuration: seeded.service,
      resolveActor: () => ({ tenantId: 't1', userId: 'operator-1', admin: false })
    });
    return { app, installationId: seeded.installationId };
  }

  it('answers the virtual generation-0 configuration with the legacy wire shape', async () => {
    const { app, installationId } = await routeServer();
    const response = await app.inject({
      url: `/api/v1/agent-installations/configuration?installationId=${installationId}`
    });
    expect(response.statusCode).toBe(200);
    const view = response.json() as Record<string, unknown>;
    expect(view['installationId']).toBe(installationId);
    // environmentId defaults to "production" like the legacy handler.
    expect(view['environmentId']).toBe('production');
    expect(view['generation']).toBe(0);
    expect(view['configuration']).toEqual([]);
    expect(view['specDigest']).toMatch(/^sha256:[0-9a-f]{64}$/);
    const schema = view['schema'] as Record<string, unknown>[];
    const logLevel = schema.find((entry) => entry['name'] === 'TLAIC_OPERATOR_LOG_LEVEL');
    expect(logLevel).toMatchObject({
      type: 'string',
      required: false,
      default: 'info',
      sensitive: false,
      changeImpact: 'reload'
    });
    // Legacy omitempty: an empty declaration default is omitted.
    const label = schema.find((entry) => entry['name'] === 'TLAIC_OPERATOR_WORKSPACE_LABEL');
    expect(label && 'default' in label).toBe(false);
    expect(view['createdBy']).toBe('');
    expect(view['updatedBy']).toBe('');
  });

  it('upserts and reads back, omitting empty binding keys on the wire', async () => {
    const { app, installationId } = await routeServer();
    const upserted = await app.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/configuration/upsert?installationId=${installationId}`,
      payload: {
        environmentId: 'production',
        expectedGeneration: 0,
        configuration: [
          { name: 'TLAIC_OPERATOR_MAX_CONCURRENT', value: '8' },
          { name: 'TLAIC_OPERATOR_LOG_LEVEL', value: 'debug' }
        ]
      }
    });
    expect(upserted.statusCode).toBe(200);
    const view = upserted.json() as Record<string, unknown>;
    expect(view['generation']).toBe(1);
    const bindings = view['configuration'] as Record<string, unknown>[];
    // Sorted by name; secretRef omitted when empty.
    expect(bindings.map((binding) => binding['name'])).toEqual([
      'TLAIC_OPERATOR_LOG_LEVEL',
      'TLAIC_OPERATOR_MAX_CONCURRENT'
    ]);
    expect('secretRef' in bindings[0]!).toBe(false);
    expect(bindings[0]!['value']).toBe('debug');
    expect(view['createdBy']).toBe('operator-1');

    const read = await app.inject({
      url: `/api/v1/agent-installations/configuration?installationId=${installationId}&environmentId=production`
    });
    expect(read.statusCode).toBe(200);
    expect((read.json() as Record<string, unknown>)['generation']).toBe(1);
  });

  it('maps the error surface: required fields, CAS conflict, unknown keys, unknown installation', async () => {
    const { app, installationId } = await routeServer();
    const missingField = await app.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/configuration/upsert?installationId=${installationId}`,
      payload: { environmentId: 'production' }
    });
    expect(missingField.statusCode).toBe(400);
    expect(missingField.json()).toMatchObject({
      error: { code: 'agent_lifecycle_required_field_missing' }
    });

    const unknownKey = await app.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/configuration/upsert?installationId=${installationId}`,
      payload: {
        environmentId: 'production',
        expectedGeneration: 0,
        configuration: [{ name: 'UNKNOWN_KEY', value: 'x' }]
      }
    });
    expect(unknownKey.statusCode).toBe(400);
    expect(unknownKey.json()).toMatchObject({
      error: { code: 'installation_configuration_unknown' }
    });

    await app.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/configuration/upsert?installationId=${installationId}`,
      payload: {
        environmentId: 'production',
        expectedGeneration: 0,
        configuration: [{ name: 'TLAIC_OPERATOR_LOG_LEVEL', value: 'debug' }]
      }
    });
    const conflict = await app.inject({
      method: 'POST',
      url: `/api/v1/agent-installations/configuration/upsert?installationId=${installationId}`,
      payload: {
        environmentId: 'production',
        expectedGeneration: 0,
        configuration: [{ name: 'TLAIC_OPERATOR_LOG_LEVEL', value: 'info' }]
      }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json()).toMatchObject({
      error: { code: 'installation_configuration_generation_conflict' }
    });

    const missing = await app.inject({
      url: '/api/v1/agent-installations/configuration?installationId=ins_missing'
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'agent_installation_not_found' } });
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('installation configuration wiring (PostgreSQL buildApp)', () => {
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

  it('requires a session and answers 404 for an unknown installation', async () => {
    const { server, cookie } = await appWithIdentity();
    const unauthenticated = await server.inject({
      url: '/api/v1/agent-installations/configuration?installationId=ins_x'
    });
    expect(unauthenticated.statusCode).toBe(401);
    const session = await cookie();
    const missing = await server.inject({
      url: '/api/v1/agent-installations/configuration?installationId=ins_x',
      headers: { cookie: session }
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'agent_installation_not_found' } });
    const upsertUnauthenticated = await server.inject({
      method: 'POST',
      url: '/api/v1/agent-installations/configuration/upsert?installationId=ins_x',
      payload: { environmentId: 'production', expectedGeneration: 0, configuration: [] }
    });
    expect(upsertUnauthenticated.statusCode).toBe(401);
  });
});
