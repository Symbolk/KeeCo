import { describe, expect, it } from 'vitest';
import type { SandboxRuntimePackageImageInspection } from '@keeco/shared/api';
import {
  applyRegisteredPackageBaseline,
  artifactDependencyDigest,
  createDockerImageSourceReference,
  createDockerAgentSpec,
  createDockerPackageManifest,
  ociReferenceDigest,
  runtimePackageKeyFromInspection,
  validateDockerAgentImageReference,
  withArtifactRevisionDigest,
  withPrimaryArtifactService
} from './dockerAgentHubDraft';

describe('createDockerImageSourceReference', () => {
  it('uses latest when version is omitted', () => {
    expect(createDockerImageSourceReference({ repository: 'Nginx' })).toEqual({
      reference: 'nginx:latest'
    });
  });

  it('combines a repository and explicit tag', () => {
    expect(
      createDockerImageSourceReference({
        repository: 'registry.example.com/team/agent',
        version: 'V1.2.0'
      })
    ).toEqual({ reference: 'registry.example.com/team/agent:v1.2.0' });
  });

  it('asks users to move an embedded tag into the version field', () => {
    expect(createDockerImageSourceReference({ repository: 'team/agent:v1' }).error).toBeTruthy();
  });
});

const DIGEST = 'a'.repeat(64);

describe('dockerAgentHubDraft', () => {
  it.each([
    ['TL-Claw', 'tl-claw'],
    ['ArtifactTrace', 'artifacttrace'],
    ['Hermes-Agent', 'hermes-agent']
  ])('discovers %s through the same OCI label contract', (advertised, expected) => {
    const inspection = {
      config: { labels: { 'io.tlaic.sandbox.package.key': advertised } }
    } as unknown as SandboxRuntimePackageImageInspection;
    expect(runtimePackageKeyFromInspection(inspection)).toBe(expected);
  });

  it('ignores malformed advertised package identities', () => {
    const inspection = {
      config: { labels: { 'io.tlaic.sandbox.package.key': '../openclaw' } }
    } as unknown as SandboxRuntimePackageImageInspection;
    expect(runtimePackageKeyFromInspection(inspection)).toBeUndefined();
  });

  it('requires an immutable OCI digest reference', () => {
    expect(
      validateDockerAgentImageReference('registry.example.com/team/agent:latest')
    ).toBeTruthy();
    expect(
      validateDockerAgentImageReference(`registry.example.com/team/agent@sha256:${DIGEST}`)
    ).toBeUndefined();
  });

  it('creates an artifact-backed Agent with a workspace surface', () => {
    const spec = createDockerAgentSpec({
      key: 'docker-agent',
      name: 'Docker Agent',
      description: 'A managed Docker agent',
      imageReference: `registry.example.com/team/agent@sha256:${DIGEST}`
    });

    expect(spec.graph.nodes.some((node) => node.kind === 'ArtifactExecution')).toBe(true);
    expect(spec.dependencyRequirements).toContainEqual({
      id: 'artifact-runtime',
      kind: 'artifact',
      revisionDigest: `sha256:${DIGEST}`
    });
    expect(spec.experience.surfaces[0]).toMatchObject({
      kind: 'workspace',
      serviceName: 'workspace'
    });
  });

  it('creates a safe editable runtime manifest baseline', () => {
    const manifest = createDockerPackageManifest({
      key: 'docker-agent',
      name: 'Docker Agent',
      description: 'A managed Docker agent',
      imageReference: `registry.example.com/team/agent@sha256:${DIGEST}`
    });

    expect(manifest.metadata.key).toBe('docker-agent');
    expect(manifest.spec.image.ref).toContain('@sha256:');
    expect(manifest.spec.services[0]).toMatchObject({
      name: 'workspace',
      primary: true,
      readiness: { kind: 'tcp' }
    });
    expect(manifest.spec.security).toMatchObject({
      noNewPrivileges: true,
      capabilityDrop: ['ALL']
    });
  });

  it('rewrites the artifact dependency digest when the image changes', () => {
    const nextDigest = 'b'.repeat(64);
    const spec = createDockerAgentSpec({
      key: 'docker-agent',
      name: 'Docker Agent',
      description: '',
      imageReference: `registry.example.com/team/agent@sha256:${DIGEST}`
    });
    expect(artifactDependencyDigest(spec)).toBe(`sha256:${DIGEST}`);
    expect(ociReferenceDigest(`registry.example.com/team/agent@sha256:${nextDigest}`)).toBe(
      nextDigest
    );
    const next = withArtifactRevisionDigest(
      spec,
      `registry.example.com/team/agent@sha256:${nextDigest}`
    );
    expect(next.dependencyRequirements).toContainEqual({
      id: 'artifact-runtime',
      kind: 'artifact',
      revisionDigest: `sha256:${nextDigest}`
    });
    expect(artifactDependencyDigest(next)).toBe(`sha256:${nextDigest}`);
  });

  it('uses a registered package as data while replacing only authoring identity and image', () => {
    const baselineManifest = createDockerPackageManifest({
      key: 'tl-claw',
      name: 'Catalog TL-Claw',
      description: 'Catalog description',
      imageReference: `registry.invalid/tl-claw@sha256:${'0'.repeat(64)}`
    });
    baselineManifest.spec.services = [
      {
        name: 'ui',
        protocol: 'http',
        containerPort: 14200,
        primary: true,
        required: true,
        webSocket: true,
        readiness: { kind: 'http', path: '/healthz', timeoutSeconds: 5 }
      },
      {
        name: 'control-gateway',
        protocol: 'http',
        containerPort: 18789,
        primary: false,
        required: true,
        webSocket: false,
        readiness: { kind: 'http', path: '/healthz', timeoutSeconds: 5 }
      }
    ];
    baselineManifest.spec.storage = [
      {
        slot: 'home',
        class: 'persistent',
        mountPath: '/home/node',
        owner: { uid: 1000, gid: 1000 },
        mode: 448,
        writer: 'workload',
        capacityMB: 4096
      }
    ];

    const selectedImage = `registry.example.com/tl-claw@sha256:${'b'.repeat(64)}`;
    const applied = applyRegisteredPackageBaseline(
      {
        agentId: 'agent-1',
        packageKey: 'tl-claw',
        manifest: baselineManifest,
        digest: 'sha256:baseline',
        version: 0,
        source: 'package'
      },
      {
        key: 'tl-claw',
        name: 'TL-Claw',
        description: '租户工作空间',
        imageReference: selectedImage
      }
    );

    expect(applied.spec.image.ref).toBe(selectedImage);
    expect(applied.metadata).toMatchObject({
      key: 'tl-claw',
      name: { zh: 'TL-Claw' },
      description: { zh: '租户工作空间' }
    });
    expect(applied.spec.services.map((service) => service.name)).toEqual(['ui', 'control-gateway']);
    expect(applied.spec.storage?.[0]?.mountPath).toBe('/home/node');
  });

  it('aligns the workspace and ArtifactExecution with the package primary service', () => {
    const spec = createDockerAgentSpec({
      key: 'tl-claw',
      name: 'TL-Claw',
      description: '',
      imageReference: `registry.example.com/tl-claw@sha256:${DIGEST}`
    });
    const manifest = createDockerPackageManifest({
      key: 'tl-claw',
      name: 'TL-Claw',
      description: '',
      imageReference: `registry.example.com/tl-claw@sha256:${DIGEST}`
    });
    manifest.spec.services[0]!.name = 'ui';

    const aligned = withPrimaryArtifactService(spec, manifest);
    const artifactNode = aligned.graph.nodes.find((node) => node.kind === 'ArtifactExecution');
    expect(artifactNode?.config.artifactExecution?.serviceName).toBe('ui');
    expect(aligned.experience.surfaces[0]?.serviceName).toBe('ui');
  });
});
