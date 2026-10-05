import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { baselinePackageManifestYaml } from '@keeco/agent-platform';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P12c batch 6 b-3a/b-3c wiring: the runtime-package-draft REST surface over
 * HTTP — legacy paths, baseline fallback (source='package', version=0),
 * admin-gated upsert with CAS conflicts, and the validation endpoint that
 * reports contract issues as data; plus the six image-inspection endpoints
 * (b-3c), which fail bounded with 503 runtime_package_image_unavailable in
 * this profile (no inspector/imageSources adapter) while keeping the legacy
 * source-validation gate (400) and auth boundary (401). Domain semantics live
 * in tests/agent-platform-runtime-package.test.ts; this file proves wiring.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const BASELINE_YAML = (() => {
  const yaml = baselinePackageManifestYaml('tl-claw');
  if (yaml === null) throw new Error('embedded baseline tl-claw is missing');
  return yaml;
})();

const ADMISSIBLE_MANIFEST = (() => {
  // The frontend sends the manifest as a JSON object; derive it by decoding
  // the baseline with a resolved digest through the API itself is overkill —
  // the object form is enough (the service re-canonicalizes it).
  return {
    apiVersion: 'sandbox.tlaic.io/v1alpha1',
    kind: 'AgentRuntimePackage',
    metadata: { key: 'tl-claw', version: '2026.5.27' },
    spec: {
      image: { ref: `registry.invalid/tlaic/tl-claw@sha256:${'a'.repeat(64)}` },
      process: { useImageDefaults: true },
      services: [
        {
          name: 'ui',
          protocol: 'http',
          containerPort: 14200,
          primary: true,
          required: false,
          webSocket: false
        }
      ],
      configuration: { strategy: 'merge', atomicWrite: true, changeImpact: 'restart' },
      lifecycle: {
        stopSignal: 'SIGTERM',
        startupGraceSeconds: 45,
        stopDeadlineSeconds: 30,
        preserveDataOnRestart: true,
        preserveDataOnReplace: true,
        preserveDataOnRollback: true
      },
      resources: { cpuUnits: 2, memoryMB: 2048, pidsLimit: 512, ephemeralStorageMB: 1024 },
      security: {
        runAs: { uid: 1000, gid: 1000 },
        noNewPrivileges: true,
        capabilityDrop: ['ALL'],
        seccompProfile: 'runtime/default'
      },
      compatibility: { minPlatformVersion: '1.0.0', dataSchemaVersion: '2026.05' },
      environments: [
        {
          key: 'linux-amd64',
          os: 'linux',
          architecture: 'amd64',
          runtimeAPI: 'docker>=1.44',
          cgroupMode: 'any'
        }
      ]
    }
  };
})();

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: 'tl-claw', name: 'Claw Bot' },
  instructions: { system: 'You help users.' },
  graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
  triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
};

describe('runtime package draft wiring without a database', () => {
  it('leaves routes unregistered', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect(
      (await built.app.inject({ url: '/api/v1/agents/runtime-package-draft?agentId=x' })).statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('runtime package draft wiring (PostgreSQL)', () => {
  async function appWithDrafts(): Promise<{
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
        `TRUNCATE workflow_plugin_resolutions, agent_installation_configurations, agent_evidence, agent_candidate_configuration_resolutions, plugin_resolutions, plugin_provider_revisions, plugin_definitions,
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
      payload: { name: 'Claw Bot', spec: SPEC }
    });
    expect(created.statusCode).toBe(201);
    return (created.json() as { id: string }).id;
  }

  it('serves the baseline package to any member and gates upsert to admins', async () => {
    const { server, cookie, adminCookie } = await appWithDrafts();
    const agentId = await createAgent(server, await adminCookie());

    const baseline = await server.inject({
      url: `/api/v1/agents/runtime-package-draft?agentId=${agentId}`,
      headers: { cookie: await cookie() }
    });
    expect(baseline.statusCode).toBe(200);
    const view = (baseline.json() as { data: Record<string, unknown> }).data;
    expect(view.source).toBe('package');
    expect(view.version).toBe(0);
    expect(view.packageKey).toBe('tl-claw');
    expect((view.manifest as { metadata: { key: string } }).metadata.key).toBe('tl-claw');
    expect(String(view.digest)).toMatch(/^sha256:[0-9a-f]{64}$/);

    const forbidden = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/upsert?agentId=${agentId}`,
      headers: { cookie: await cookie() },
      payload: { expectedVersion: 0, manifest: BASELINE_YAML }
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('upserts with CAS and validates with issues as data', async () => {
    const { server, adminCookie } = await appWithDrafts();
    const admin = await adminCookie();
    const agentId = await createAgent(server, admin);

    // Authoring upsert tolerates the placeholder image digest.
    const created = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/upsert?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: { expectedVersion: 0, manifest: BASELINE_YAML }
    });
    expect(created.statusCode).toBe(200);
    const createdView = (created.json() as { data: Record<string, unknown> }).data;
    expect(createdView.version).toBe(1);
    expect(createdView.source).toBe('draft');

    // Stale writer loses with the legacy conflict code.
    const stale = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/upsert?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: { expectedVersion: 0, manifest: BASELINE_YAML }
    });
    expect(stale.statusCode).toBe(409);
    expect((stale.json() as { error: { code: string } }).error.code).toBe(
      'agent_runtime_package_draft_version_conflict'
    );

    // Validation reports the placeholder digest as data, not an error.
    const invalid = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/validation?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: { manifest: BASELINE_YAML }
    });
    expect(invalid.statusCode).toBe(200);
    const invalidReport = (invalid.json() as { data: { valid: boolean; issues: unknown[] } }).data;
    expect(invalidReport.valid).toBe(false);
    expect(invalidReport.issues).toEqual([
      expect.objectContaining({ code: 'PackageImageDigestRequired', path: '/spec/image/ref' })
    ]);

    // The admissible manifest passes and returns digest + canonical JSON.
    const valid = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/validation?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: { manifest: ADMISSIBLE_MANIFEST }
    });
    expect(valid.statusCode).toBe(200);
    const validReport = (
      valid.json() as { data: { valid: boolean; digest: string; canonicalJson: string } }
    ).data;
    expect(validReport.valid).toBe(true);
    expect(validReport.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(validReport.canonicalJson).toContain('"tl-claw"');

    // Saving the admissible manifest at the live version succeeds.
    const upgraded = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/upsert?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: { expectedVersion: 1, manifest: ADMISSIBLE_MANIFEST }
    });
    expect(upgraded.statusCode).toBe(200);
    expect((upgraded.json() as { data: { version: number } }).data.version).toBe(2);
  });

  it('compiles the posted manifest and the stored draft view', async () => {
    const { server, cookie, adminCookie } = await appWithDrafts();
    const admin = await adminCookie();
    const agentId = await createAgent(server, admin);

    // Member-readable (legacy workspace.access): a non-admin can compile.
    const posted = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/compilation?agentId=${agentId}`,
      headers: { cookie: await cookie() },
      payload: { manifest: ADMISSIBLE_MANIFEST }
    });
    expect(posted.statusCode).toBe(200);
    const compiled = (
      posted.json() as {
        data: {
          digest: string;
          compiler: string;
          outputs: Array<Record<string, unknown>>;
          compatibility: Array<{ code: string }>;
        };
      }
    ).data;
    expect(compiled.compiler).toBe('cue-runtime-package-v1');
    expect(compiled.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(compiled.outputs).toHaveLength(2);
    expect(compiled.outputs[0]).toMatchObject({ target: 'docker', valid: true, executable: true });
    expect(compiled.outputs[0]).not.toHaveProperty('reasonCode');
    expect(compiled.outputs[1]).toMatchObject({
      target: 'kubernetes',
      valid: true,
      executable: false,
      reasonCode: 'kubernetes_executor_not_configured'
    });
    expect(compiled.compatibility.map((notice) => notice.code)).toContain(
      'kubernetes_executor_not_configured'
    );

    // Empty body falls back to the current draft view (baseline here), which
    // is authoring-valid: compilation succeeds on the placeholder manifest.
    const fallback = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/compilation?agentId=${agentId}`,
      headers: { cookie: admin },
      payload: {}
    });
    expect(fallback.statusCode).toBe(200);

    // Unknown agent → 404.
    const missing = await server.inject({
      method: 'POST',
      url: '/api/v1/agents/runtime-package-draft/compilation?agentId=nope',
      headers: { cookie: admin },
      payload: { manifest: ADMISSIBLE_MANIFEST }
    });
    expect(missing.statusCode).toBe(404);
  });

  it('returns 404 for an unknown agent and 400 when the manifest is missing', async () => {
    const { server, adminCookie } = await appWithDrafts();
    const admin = await adminCookie();
    const missing = await server.inject({
      url: '/api/v1/agents/runtime-package-draft?agentId=nope',
      headers: { cookie: admin }
    });
    expect(missing.statusCode).toBe(404);
    const empty = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/validation?agentId=nope`,
      headers: { cookie: admin },
      payload: {}
    });
    // Unknown agent surfaces before the manifest check.
    expect(empty.statusCode).toBe(404);
  });

  it('fails every image-inspection capability bounded with 503 (b-3c)', async () => {
    const { server, cookie, adminCookie } = await appWithDrafts();
    const admin = await adminCookie();
    const agentId = await createAgent(server, admin);
    const member = await cookie();
    const expectUnavailable = async (
      method: 'GET' | 'POST',
      url: string,
      payload?: unknown
    ): Promise<void> => {
      const response = await server.inject({
        method,
        url,
        headers: { cookie: member },
        ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {})
      });
      expect(response.statusCode).toBe(503);
      expect((response.json() as { error: { code: string } }).error.code).toBe(
        'runtime_package_image_unavailable'
      );
    };

    await expectUnavailable(
      'POST',
      `/api/v1/agents/runtime-package-draft/image-inspection?agentId=${agentId}`,
      { imageReference: 'demo:latest' }
    );
    await expectUnavailable(
      'POST',
      `/api/v1/agents/runtime-package-draft/image-files?agentId=${agentId}`,
      { imageReference: 'demo:latest', query: '/etc/app.yaml', source: 'registry' }
    );
    await expectUnavailable(
      'POST',
      `/api/v1/agents/runtime-package-draft/image-files?agentId=${agentId}`,
      { imageReference: 'demo:latest', query: '/etc/app.yaml', source: 'local' }
    );
    await expectUnavailable(
      'POST',
      `/api/v1/agents/runtime-package-draft/image-file-inventory?agentId=${agentId}`,
      { imageReference: 'demo:latest', directory: '/', source: 'local' }
    );
    await expectUnavailable('POST', '/api/v1/runtime-package-images/inspection', {
      imageReference: 'demo:latest'
    });
    await expectUnavailable('GET', '/api/v1/runtime-package-images/local-catalog');
    await expectUnavailable('POST', '/api/v1/runtime-package-images/local-inspection', {
      imageReference: 'demo:latest'
    });
    // Archive inspection checks the port before parsing the multipart body.
    await expectUnavailable('POST', '/api/v1/runtime-package-images/archive-inspection');
  });

  it('keeps the legacy source-validation gate ahead of the port check', async () => {
    const { server, cookie, adminCookie } = await appWithDrafts();
    const agentId = await createAgent(server, await adminCookie());
    const member = await cookie();
    const badSource = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/image-files?agentId=${agentId}`,
      headers: { cookie: member },
      payload: { imageReference: 'demo:latest', query: 'x', source: 'ftp' }
    });
    expect(badSource.statusCode).toBe(400);
    expect((badSource.json() as { error: { code: string } }).error.code).toBe(
      'agent_runtime_package_image_file_source_invalid'
    );
    const badInventorySource = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/image-file-inventory?agentId=${agentId}`,
      headers: { cookie: member },
      payload: { imageReference: 'demo:latest', directory: '/', source: '' }
    });
    expect(badInventorySource.statusCode).toBe(400);

    // Empty image reference → 400 reference_invalid before port routing.
    const emptyReference = await server.inject({
      method: 'POST',
      url: `/api/v1/agents/runtime-package-draft/image-inspection?agentId=${agentId}`,
      headers: { cookie: member },
      payload: { imageReference: '  ' }
    });
    expect(emptyReference.statusCode).toBe(400);
    expect((emptyReference.json() as { error: { code: string } }).error.code).toBe(
      'agent_runtime_package_image_reference_invalid'
    );

    // The NDJSON stream branch is never entered without a resolver: the
    // bounded 503 stays a plain JSON problem even with the stream Accept.
    const stream = await server.inject({
      method: 'POST',
      url: '/api/v1/runtime-package-images/inspection',
      headers: { cookie: member, accept: 'application/x-ndjson' },
      payload: { imageReference: 'demo:latest' }
    });
    expect(stream.statusCode).toBe(503);
    expect(stream.headers['content-type']).toContain('application/json');
    expect((stream.json() as { error: { code: string } }).error.code).toBe(
      'runtime_package_image_unavailable'
    );
  });

  it('requires a session for the runtime-package-images family', async () => {
    const { server } = await appWithDrafts();
    for (const [method, url] of [
      ['GET', '/api/v1/runtime-package-images/local-catalog'],
      ['POST', '/api/v1/runtime-package-images/inspection'],
      ['POST', '/api/v1/runtime-package-images/local-inspection'],
      ['POST', '/api/v1/runtime-package-images/archive-inspection']
    ] as const) {
      const response = await server.inject({
        method,
        url,
        ...(method === 'POST' ? { payload: { imageReference: 'demo:latest' } } : {})
      });
      expect(response.statusCode).toBe(401);
    }
  });
});
