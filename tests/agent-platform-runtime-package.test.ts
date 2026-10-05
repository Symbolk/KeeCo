import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentAuthoringService,
  baselinePackageManifestYaml,
  decodeAuthoringPackageManifest,
  decodePackageManifest,
  InMemoryAgentPlatformStore,
  PackageManifestIssueError,
  PgAgentPlatformStore,
  RuntimePackageDraftService,
  RuntimePackageImageService,
  validateRuntimePackageImageFileSource,
  type AgentPlatformStore,
  type OCIImageFileInventory,
  type OCIImageFileMatch,
  type OCIImageInspection
} from '@keeco/agent-platform';

/**
 * P12c batch 6 b-3a: package manifest codec + runtime package draft service.
 * The codec replicates the legacy go-yaml v3.0.5 scalar resolution, the
 * closed-contract shape decode and the fourteen admissibility gates; the
 * service preserves the legacy CAS/digest/baseline-fallback semantics. The
 * draft suite runs identically against the in-memory and PostgreSQL stores.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const BASELINE_KEY = 'tl-claw';
const BASELINE_YAML = (() => {
  const yaml = baselinePackageManifestYaml(BASELINE_KEY);
  if (yaml === null) throw new Error('embedded baseline tl-claw is missing');
  return yaml;
})();

/** A fully admissible manifest: the baseline with a resolved image digest. */
const ADMISSIBLE_YAML = BASELINE_YAML.replace(
  `sha256:${'0'.repeat(64)}`,
  `sha256:${'a'.repeat(64)}`
);

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: BASELINE_KEY, name: 'Claw Bot' },
  instructions: { system: 'You help users.' },
  graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
  triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
};

describe('package manifest codec', () => {
  it('decodes the embedded baseline in authoring mode with a stable digest', () => {
    const document = decodeAuthoringPackageManifest(BASELINE_YAML);
    expect(document.packageKey).toBe(BASELINE_KEY);
    expect(document.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(document.operatorConfig).toHaveLength(3);
    expect(document.injection).toEqual({
      modelEgressConfigured: true,
      modelEnvironmentBinding: false,
      modelConfigProjection: true,
      pluginEnvironmentBinding: false,
      pluginConfigProjection: false
    });
    // Canonical form round-trips: YAML and its canonical JSON digest alike.
    const reparsed = decodeAuthoringPackageManifest(document.canonicalJson);
    expect(reparsed.digest).toBe(document.digest);
    expect(reparsed.canonicalJson).toBe(document.canonicalJson);
  });

  it('defers admissibility in authoring mode but enforces it on admission', () => {
    expect(() => decodePackageManifest(BASELINE_YAML)).toThrowError(PackageManifestIssueError);
    try {
      decodePackageManifest(BASELINE_YAML);
      expect.unreachable();
    } catch (error) {
      const issue = error as PackageManifestIssueError;
      expect(issue.issueCode).toBe('PackageImageDigestRequired');
      expect(issue.issuePath).toBe('/spec/image/ref');
    }
    expect(decodePackageManifest(ADMISSIBLE_YAML).digest).toMatch(/^sha256:/);
  });

  it('resolves scalars with go-yaml v3 semantics (no YAML 1.1 booleans)', () => {
    const manifest = (description: string, mode: string): string => `
apiVersion: sandbox.tlaic.io/v1alpha1
kind: AgentRuntimePackage
metadata: { key: tl-claw, version: 1.0.0, description: ${description} }
spec:
  image: { ref: registry.invalid/x@sha256:${'0'.repeat(64)} }
  storage:
    - { slot: home, class: persistent, mountPath: /home/node,
        owner: { uid: 1000, gid: 1000 }, mode: ${mode}, writer: workload, capacityMB: 1,
        atomicWriteRequired: true }
`;
    // yes stays a string (go-yaml v3 dropped YAML 1.1 booleans)
    const yesDoc = decodeAuthoringPackageManifest(manifest('yes', '448'));
    expect(yesDoc.manifest.metadata.description).toBe('yes');
    // leading-zero octal: 0777 → 511; decimal 448 stays 448
    const octalDoc = decodeAuthoringPackageManifest(manifest('x', '0777'));
    expect(octalDoc.canonicalJson).toContain('"mode":511');
    const decimalDoc = decodeAuthoringPackageManifest(manifest('x', '448'));
    expect(decimalDoc.canonicalJson).toContain('"mode":448');
    // 08 is not octal-parseable and resolves to a float like Go
    const floatDoc = decodeAuthoringPackageManifest(manifest('x', '08'));
    expect(floatDoc.canonicalJson).toContain('"mode":8');
    // implicit timestamps are forbidden
    try {
      decodeAuthoringPackageManifest(manifest('2020-01-01', '448'));
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestMalformed');
    }
  });

  it('rejects aliases, merge keys and duplicate fields', () => {
    const withAlias = `${BASELINE_YAML}\nanchor-test: &a 1\nalias-test: *a\n`;
    try {
      decodeAuthoringPackageManifest(withAlias);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestAliasForbidden');
    }
    const duplicate =
      'apiVersion: sandbox.tlaic.io/v1alpha1\napiVersion: sandbox.tlaic.io/v1alpha1\n';
    try {
      decodeAuthoringPackageManifest(duplicate);
      expect.unreachable();
    } catch (error) {
      const issue = error as PackageManifestIssueError;
      expect(issue.issueCode).toBe('PackageManifestDuplicateField');
      expect(issue.issuePath).toBe('/apiVersion');
    }
    const mergeKey = 'metadata:\n  <<: { key: tl-claw }\n';
    try {
      decodeAuthoringPackageManifest(mergeKey);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestAliasForbidden');
    }
  });

  it('rejects unknown fields and malformed shapes as closed-contract issues', () => {
    const unknown = `${ADMISSIBLE_YAML}\nsurprise: true\n`;
    try {
      decodePackageManifest(unknown);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestUnknownField');
    }
    const wrongType = ADMISSIBLE_YAML.replace('containerPort: 14200', 'containerPort: "oops"');
    try {
      decodePackageManifest(wrongType);
      expect.unreachable();
    } catch (error) {
      expect((error as PackageManifestIssueError).issueCode).toBe('PackageManifestMalformed');
    }
  });

  it('enforces the admissibility gates with legacy codes and paths', () => {
    const expectIssue = (mutate: (source: string) => string, code: string, path: string): void => {
      try {
        decodePackageManifest(mutate(ADMISSIBLE_YAML));
        expect.unreachable();
      } catch (error) {
        const issue = error as PackageManifestIssueError;
        expect(issue.issueCode).toBe(code);
        expect(issue.issuePath).toBe(path);
      }
    };
    expectIssue(
      (source) => source.replace('preserveDataOnRollback: true', 'preserveDataOnRollback: false'),
      'PackageDataPreservationRequired',
      '/spec/lifecycle/preserveDataOnRollback'
    );
    expectIssue(
      (source) => source.replace('mode: 448', 'mode: 447'),
      'PackageUnsafeMode',
      '/spec/storage/0/mode'
    );
    expectIssue(
      (source) => source.replace('noNewPrivileges: true', 'noNewPrivileges: false'),
      'PackageValueInvalid',
      '/spec/security/noNewPrivileges'
    );
    expectIssue(
      (source) => source.replace('capabilityDrop: [ALL]', 'capabilityDrop: [SYS_ADMIN]'),
      'PackageValueInvalid',
      '/spec/security/capabilityDrop'
    );
    expectIssue(
      (source) => source.replace('atomicWrite: true', 'atomicWrite: false'),
      'PackageValueInvalid',
      '/spec/configuration/atomicWrite'
    );
  });
});

interface Harness {
  authoring: AgentAuthoringService;
  drafts: RuntimePackageDraftService;
  store: AgentPlatformStore;
}

function makeHarness(store: AgentPlatformStore): Harness {
  return {
    authoring: new AgentAuthoringService(store),
    drafts: new RuntimePackageDraftService(store),
    store
  };
}

const ACTOR = { tenantId: 't1', userId: 'author-1' };

async function agentWithKey(h: Harness, spec: unknown = SPEC): Promise<string> {
  const { agent } = await h.authoring.createAgent({
    tenantId: 't1',
    name: 'Claw Bot',
    actor: 'author-1',
    spec
  });
  return agent.id;
}

function contractSuite(label: string, make: () => Promise<Harness>): void {
  describe(`runtime package drafts (${label})`, () => {
    it('falls back to the embedded baseline package when no draft row exists', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const view = await h.drafts.getDraft(ACTOR, agentId);
      expect(view.source).toBe('package');
      expect(view.version).toBe(0);
      expect(view.packageKey).toBe(BASELINE_KEY);
      expect(view.digest).toBe(decodeAuthoringPackageManifest(BASELINE_YAML).digest);
      expect(JSON.parse(view.manifest)).toMatchObject({
        apiVersion: 'sandbox.tlaic.io/v1alpha1',
        kind: 'AgentRuntimePackage',
        metadata: { key: BASELINE_KEY }
      });
    });

    it('rejects the baseline fallback for an unknown package key', async () => {
      const h = await make();
      const agentId = await agentWithKey(h, {
        ...SPEC,
        metadata: { key: 'unknown-package', name: 'Mystery Bot' }
      });
      await expect(h.drafts.getDraft(ACTOR, agentId)).rejects.toMatchObject({
        code: 'agent_authoring_draft_invalid'
      });
    });

    it('creates a draft with CAS and echoes the stored digest on read', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const created = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: BASELINE_YAML
      });
      expect(created.source).toBe('draft');
      expect(created.version).toBe(1);
      const read = await h.drafts.getDraft(ACTOR, agentId);
      expect(read.source).toBe('draft');
      expect(read.version).toBe(1);
      expect(read.digest).toBe(created.digest);
      expect(read.manifest).toBe(created.manifest);
    });

    it('bumps the version on update and rejects stale writers with 409 semantics', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: BASELINE_YAML
      });
      const updated = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 1,
        manifest: ADMISSIBLE_YAML
      });
      expect(updated.version).toBe(2);
      await expect(
        h.drafts.upsertDraft(ACTOR, { agentId, expectedVersion: 1, manifest: ADMISSIBLE_YAML })
      ).rejects.toMatchObject({ code: 'agent_runtime_package_draft_version_conflict' });
    });

    it('rejects a first write that expects a non-zero version', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      await expect(
        h.drafts.upsertDraft(ACTOR, { agentId, expectedVersion: 3, manifest: BASELINE_YAML })
      ).rejects.toMatchObject({ code: 'agent_runtime_package_draft_version_conflict' });
    });

    it('rejects a manifest whose package key does not match the agent', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const foreign = BASELINE_YAML.replace('key: tl-claw', 'key: artifacttrace');
      await expect(
        h.drafts.upsertDraft(ACTOR, { agentId, expectedVersion: 0, manifest: foreign })
      ).rejects.toMatchObject({ issueCode: 'PackageValueInvalid', issuePath: '/metadata/key' });
    });

    it('reports admission issues as validation data instead of failing', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const report = await h.drafts.validateDraft(ACTOR, {
        agentId,
        manifest: BASELINE_YAML
      });
      expect(report.valid).toBe(false);
      expect(report.issues).toEqual([
        expect.objectContaining({
          code: 'PackageImageDigestRequired',
          path: '/spec/image/ref'
        })
      ]);
      const valid = await h.drafts.validateDraft(ACTOR, { agentId, manifest: ADMISSIBLE_YAML });
      expect(valid.valid).toBe(true);
      expect(valid.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(valid.canonicalJson.length).toBeGreaterThan(0);
      expect(valid.issues).toEqual([]);
    });

    it('resolves canonical manifests by digest and rejects mismatches', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const created = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: ADMISSIBLE_YAML
      });
      const canonical = await h.drafts.resolveCanonicalManifest('t1', agentId, created.digest);
      expect(canonical).toBe(created.manifest);
      await expect(
        h.drafts.resolveCanonicalManifest('t1', agentId, `sha256:${'f'.repeat(64)}`)
      ).rejects.toMatchObject({ code: 'agent_runtime_package_draft_digest_mismatch' });
    });

    it('binds a construction to the current draft via resolveDraftDocument', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      // Baseline fallback (source='package') never satisfies a pinned digest.
      await expect(
        h.drafts.resolveDraftDocument(ACTOR, agentId, `sha256:${'e'.repeat(64)}`)
      ).rejects.toMatchObject({ code: 'oci_runtime_package_draft_mismatch' });
      const created = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: ADMISSIBLE_YAML
      });
      // A stale pinned digest conflicts even though a draft exists.
      await expect(
        h.drafts.resolveDraftDocument(ACTOR, agentId, `sha256:${'f'.repeat(64)}`)
      ).rejects.toMatchObject({ code: 'oci_runtime_package_draft_mismatch' });
      const document = await h.drafts.resolveDraftDocument(ACTOR, agentId, created.digest);
      expect(document.packageKey).toBe(BASELINE_KEY);
      expect(document.digest).toBe(created.digest);
      expect(document.injection.modelEgressConfigured).toBe(true);
    });

    it('maps admission decode failures to manifest_invalid on the construction path', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      // Authoring-admissible but admission-invalid (unresolved image digest).
      const created = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: BASELINE_YAML
      });
      await expect(
        h.drafts.resolveDraftDocument(ACTOR, agentId, created.digest)
      ).rejects.toMatchObject({ code: 'agent_runtime_package_manifest_invalid' });
    });

    it('requires the agent authoring draft to exist', async () => {
      const h = await make();
      await expect(h.drafts.getDraft(ACTOR, 'missing-agent')).rejects.toMatchObject({
        code: 'agent_draft_not_found'
      });
    });

    it('compiles the posted manifest into docker + kubernetes outputs', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const result = await h.drafts.compileDraft(ACTOR, {
        agentId,
        manifest: ADMISSIBLE_YAML
      });
      expect(result.compiler).toBe('cue-runtime-package-v1');
      expect(result.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(result.outputs).toHaveLength(2);
      const [docker, kubernetes] = result.outputs;
      expect(docker).toMatchObject({ target: 'docker', format: 'yaml', valid: true });
      expect(docker?.executable).toBe(true);
      expect(docker?.content).toContain('image: registry.invalid/tlaic/tl-claw@sha256:');
      expect(docker?.content).toContain('pids_limit: 512');
      expect(docker?.content).toContain('no-new-privileges:true');
      expect(kubernetes).toMatchObject({
        target: 'kubernetes',
        valid: true,
        executable: false,
        reasonCode: 'kubernetes_executor_not_configured'
      });
      expect(kubernetes?.content).toContain('kind: Deployment');
      expect(kubernetes?.content).toContain('kind: PersistentVolumeClaim');
      expect(result.compatibility.map((notice) => notice.code)).toEqual([
        'docker_readiness_platform_probe',
        'kubernetes_executor_not_configured',
        'kubernetes_pids_limit_runtime_policy'
      ]);
    });

    it('compiles the stored draft when the body carries no manifest', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const created = await h.drafts.upsertDraft(ACTOR, {
        agentId,
        expectedVersion: 0,
        manifest: ADMISSIBLE_YAML
      });
      const result = await h.drafts.compileDraft(ACTOR, { agentId, manifest: '' });
      expect(result.digest).toBe(created.digest);
    });

    it('maps manifest issues to manifest_invalid and keeps the input gate internal', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      // Malformed body → decode issue → 400 agent_runtime_package_manifest_invalid.
      await expect(
        h.drafts.compileDraft(ACTOR, { agentId, manifest: '{not yaml' })
      ).rejects.toMatchObject({ code: 'agent_runtime_package_manifest_invalid' });
      // Authoring-valid but compiler-input-invalid (memoryMB < 128) → plain
      // internal error, the legacy generic-error → 500 path.
      const thin = ADMISSIBLE_YAML.replace('memoryMB: 2048', 'memoryMB: 64');
      await expect(h.drafts.compileDraft(ACTOR, { agentId, manifest: thin })).rejects.toMatchObject(
        { name: 'RuntimePackageInputError' }
      );
    });

    it('fails bounded when the compiler port is detached and requires the agent', async () => {
      const h = await make();
      const agentId = await agentWithKey(h);
      const detached = new RuntimePackageDraftService(h.store, { compiler: null });
      await expect(
        detached.compileDraft(ACTOR, { agentId, manifest: ADMISSIBLE_YAML })
      ).rejects.toMatchObject({ code: 'runtime_package_compiler_unavailable' });
      await expect(
        h.drafts.compileDraft(ACTOR, { agentId: 'missing-agent', manifest: ADMISSIBLE_YAML })
      ).rejects.toMatchObject({ code: 'agent_not_found' });
    });
  });
}

contractSuite('memory', () => Promise.resolve(makeHarness(new InMemoryAgentPlatformStore())));

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('runtime package drafts (PostgreSQL)', () => {
  async function makePg(): Promise<Harness> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    await pool.query(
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
    return makeHarness(new PgAgentPlatformStore(pool));
  }

  contractSuite('pg', makePg);
});

/**
 * P12c batch 6 b-3c: runtime package image inspection ports. Without an
 * inspector/imageSources adapter every capability fails bounded (503
 * runtime_package_image_unavailable) instead of the legacy generic 500; the
 * source gate still runs first (400 source_invalid) and a stubbed port proves
 * the routing.
 */
describe('runtime package image service', () => {
  const IMAGE_ACTOR = { tenantId: 't1', userId: 'viewer-1' };

  const stubInspection: OCIImageInspection = {
    requestedReference: 'demo:latest',
    resolvedImageRef: `demo@sha256:${'a'.repeat(64)}`,
    digest: `sha256:${'a'.repeat(64)}`,
    architecture: 'amd64',
    os: 'linux',
    metadata: {
      manifestMediaType: 'application/vnd.oci.image.manifest.v1+json',
      manifestSizeBytes: 100,
      artifactType: '',
      config: {
        digest: `sha256:${'b'.repeat(64)}`,
        mediaType: 'application/vnd.oci.image.config.v1+json',
        sizeBytes: 50
      },
      layers: [],
      compressedLayerSizeBytes: 0,
      totalDescriptorSizeBytes: 150,
      labelCount: 0,
      annotationCount: 0,
      historyEntryCount: 0,
      createdAt: '2026-09-18T00:00:00Z',
      author: '',
      variant: '',
      osVersion: ''
    },
    config: {
      exposedPorts: [],
      env: [],
      entrypoint: [],
      cmd: [],
      workingDir: '',
      user: '',
      stopSignal: '',
      volumes: [],
      labels: {}
    },
    suggestions: {
      image: { ref: 'demo:latest' },
      process: { entrypoint: [], arguments: [], workingDirectory: '', environment: [] },
      services: [],
      lifecycle: { stopSignal: '' },
      environments: []
    }
  };

  it('fails every capability bounded when no port is attached', async () => {
    const images = new RuntimePackageImageService({});
    expect(images.inspectorAvailable).toBe(false);
    expect(images.imageSourcesAvailable).toBe(false);
    await expect(
      images.inspectImage(IMAGE_ACTOR, 'agent-1', 'demo:latest', null)
    ).rejects.toMatchObject({ code: 'runtime_package_image_unavailable' });
    await expect(images.resolveImage(IMAGE_ACTOR, 'demo:latest', null)).rejects.toMatchObject({
      code: 'runtime_package_image_unavailable'
    });
    await expect(images.listLocalImages(IMAGE_ACTOR)).rejects.toMatchObject({
      code: 'runtime_package_image_unavailable'
    });
    await expect(images.inspectLocalImage(IMAGE_ACTOR, 'demo:latest')).rejects.toMatchObject({
      code: 'runtime_package_image_unavailable'
    });
    await expect(
      images.lookupImageFiles(IMAGE_ACTOR, 'agent-1', {
        imageReference: 'demo:latest',
        query: '/etc/app/config.yaml',
        source: 'registry',
        credentials: null
      })
    ).rejects.toMatchObject({ code: 'runtime_package_image_unavailable' });
    await expect(
      images.listImageFiles(IMAGE_ACTOR, 'agent-1', {
        imageReference: 'demo:latest',
        directory: '/',
        source: 'local',
        credentials: null
      })
    ).rejects.toMatchObject({ code: 'runtime_package_image_unavailable' });
  });

  it('validates the file source before consulting any port', async () => {
    const images = new RuntimePackageImageService({});
    await expect(
      images.lookupImageFiles(IMAGE_ACTOR, 'agent-1', {
        imageReference: 'demo:latest',
        query: 'x',
        source: 'ftp',
        credentials: null
      })
    ).rejects.toMatchObject({ code: 'agent_runtime_package_image_file_source_invalid' });
    await expect(
      images.listImageFiles(IMAGE_ACTOR, 'agent-1', {
        imageReference: 'demo:latest',
        directory: '/',
        source: '',
        credentials: null
      })
    ).rejects.toMatchObject({ code: 'agent_runtime_package_image_file_source_invalid' });
    expect(validateRuntimePackageImageFileSource('local')).toBe('local');
    expect(validateRuntimePackageImageFileSource('registry')).toBe('registry');
  });

  it('rejects an empty image reference before port routing', async () => {
    const images = new RuntimePackageImageService({});
    await expect(images.inspectImage(IMAGE_ACTOR, 'agent-1', '  ', null)).rejects.toMatchObject({
      code: 'agent_runtime_package_image_reference_invalid'
    });
    await expect(images.resolveImage(IMAGE_ACTOR, '', null)).rejects.toMatchObject({
      code: 'agent_runtime_package_image_reference_invalid'
    });
  });

  it('routes to the stubbed ports and wraps the local single-file read', async () => {
    const match: OCIImageFileMatch = { path: '/etc/app/config.yaml', content: 'key: value' };
    const inventory: OCIImageFileInventory = {
      directory: '/etc',
      entries: [
        { path: '/etc/app', name: 'app', kind: 'directory', sizeBytes: 0, editable: false }
      ],
      truncated: false
    };
    const credentials = { username: 'u', password: 'p' };
    const seen: string[] = [];
    const images = new RuntimePackageImageService({
      inspector: {
        inspect: async (_actor, agentId, reference, creds) => {
          seen.push(`inspect:${agentId}:${reference}:${creds?.username}`);
          return stubInspection;
        },
        lookupFiles: async () => [match],
        listFiles: async () => inventory,
        resolve: async (_actor, reference) => {
          seen.push(`resolve:${reference}`);
          return stubInspection;
        }
      },
      imageSources: {
        listLocalImages: async () => [
          { reference: 'demo:latest', imageId: 'sha256:abc', sizeBytes: 10, createdAt: 'now' }
        ],
        inspectLocalImage: async () => stubInspection,
        importDockerArchive: async () => stubInspection,
        readLocalImageFile: async () => match,
        listLocalImageFiles: async () => inventory
      }
    });
    expect(images.inspectorAvailable).toBe(true);
    expect(images.imageSourcesAvailable).toBe(true);

    const inspected = await images.inspectImage(IMAGE_ACTOR, 'agent-1', 'demo:latest', credentials);
    expect(inspected.digest).toBe(stubInspection.digest);
    expect(seen).toContain('inspect:agent-1:demo:latest:u');

    const resolved = await images.resolveImage(IMAGE_ACTOR, 'demo:latest', null);
    expect(resolved.resolvedImageRef).toBe(stubInspection.resolvedImageRef);

    // local lookup wraps the single read into a one-element match list
    const localMatches = await images.lookupImageFiles(IMAGE_ACTOR, 'agent-1', {
      imageReference: 'demo:latest',
      query: '/etc/app/config.yaml',
      source: 'local',
      credentials: null
    });
    expect(localMatches).toEqual([match]);
    const registryMatches = await images.lookupImageFiles(IMAGE_ACTOR, 'agent-1', {
      imageReference: 'demo:latest',
      query: '*.yaml',
      source: 'registry',
      credentials
    });
    expect(registryMatches).toEqual([match]);

    const localInventory = await images.listImageFiles(IMAGE_ACTOR, 'agent-1', {
      imageReference: 'demo:latest',
      directory: '/etc',
      source: 'local',
      credentials: null
    });
    expect(localInventory.directory).toBe('/etc');
    const registryInventory = await images.listImageFiles(IMAGE_ACTOR, 'agent-1', {
      imageReference: 'demo:latest',
      directory: '/etc',
      source: 'registry',
      credentials
    });
    expect(registryInventory.entries).toHaveLength(1);

    const catalog = await images.listLocalImages(IMAGE_ACTOR);
    expect(catalog[0]).toMatchObject({ reference: 'demo:latest', imageId: 'sha256:abc' });
    const localInspection = await images.inspectLocalImage(IMAGE_ACTOR, 'demo:latest');
    expect(localInspection.os).toBe('linux');
  });
});
