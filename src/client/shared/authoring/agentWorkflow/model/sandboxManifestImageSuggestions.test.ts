import { describe, expect, it } from 'vitest';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageImageInspection
} from '@tlaic/shared/api';
import {
  applyAllImageSuggestionsExceptEnv,
  applyEnvironmentArch,
  applyImageRuntimeIdentity,
  applyProcessDefaults,
  applyResolvedImage,
  applyServicePorts,
  buildProbeReference,
  summarizeInspection
} from './sandboxManifestImageSuggestions';

const VALID_DIGEST = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function baseManifest(overrides?: Partial<SandboxPackageManifest['spec']>): SandboxPackageManifest {
  return {
    apiVersion: 'sandbox.tlaic.io/v1alpha1',
    kind: 'AgentRuntimePackage',
    metadata: { key: 'pkg', version: '1.0.0' },
    spec: {
      image: { ref: `registry.example.com/app@sha256:${VALID_DIGEST}` },
      process: {
        useImageDefaults: true,
        workingDirectory: '/workspace',
        environment: [{ name: 'MODE', source: 'literal', value: 'test' }]
      },
      services: [
        {
          name: 'ui',
          protocol: 'http',
          containerPort: 14200,
          primary: true,
          required: true,
          webSocket: false
        }
      ],
      configuration: { strategy: 'replace', atomicWrite: true, changeImpact: 'restart' },
      lifecycle: {
        stopSignal: 'SIGTERM',
        startupGraceSeconds: 10,
        stopDeadlineSeconds: 5,
        preserveDataOnRestart: true,
        preserveDataOnReplace: true,
        preserveDataOnRollback: true
      },
      resources: { cpuUnits: 1, memoryMB: 128, pidsLimit: 64, ephemeralStorageMB: 64 },
      security: {
        runAs: { uid: 10001, gid: 10001 },
        noNewPrivileges: true,
        capabilityDrop: ['ALL'],
        seccompProfile: 'runtime/default'
      },
      compatibility: { minPlatformVersion: '1.0.0', dataSchemaVersion: '1' },
      environments: [
        {
          key: 'linux-amd64',
          os: 'linux',
          architecture: 'amd64',
          runtimeAPI: 'docker>=1.44',
          cgroupMode: 'any'
        }
      ],
      ...overrides
    }
  };
}

function inspection(
  overrides?: Partial<SandboxRuntimePackageImageInspection>
): SandboxRuntimePackageImageInspection {
  return {
    requestedReference: 'registry.example.com/app:latest',
    resolvedImageRef: `registry.example.com/app@sha256:${VALID_DIGEST}`,
    digest: `sha256:${VALID_DIGEST}`,
    architecture: 'amd64',
    os: 'linux',
    metadata: {
      manifestMediaType: 'application/vnd.oci.image.manifest.v1+json',
      manifestSizeBytes: 640,
      artifactType: '',
      config: {
        digest: `sha256:${VALID_DIGEST}`,
        mediaType: 'application/vnd.oci.image.config.v1+json',
        sizeBytes: 120
      },
      layers: [
        {
          position: 1,
          digest: `sha256:${VALID_DIGEST}`,
          mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip',
          sizeBytes: 1024
        }
      ],
      compressedLayerSizeBytes: 1024,
      totalDescriptorSizeBytes: 1144,
      labelCount: 0,
      annotationCount: 0,
      historyEntryCount: 1,
      createdAt: '2026-08-07T10:30:00Z',
      author: '',
      variant: '',
      osVersion: ''
    },
    config: {
      exposedPorts: ['80/tcp', '443/tcp'],
      env: ['PATH=/usr/bin'],
      entrypoint: ['/entrypoint.sh'],
      cmd: ['serve'],
      workingDir: '/app',
      user: '1000',
      stopSignal: 'SIGTERM',
      volumes: [],
      labels: {}
    },
    suggestions: {
      image: { ref: `registry.example.com/app@sha256:${VALID_DIGEST}` },
      process: {
        entrypoint: ['/entrypoint.sh'],
        arguments: ['serve'],
        workingDirectory: '/app',
        environment: [{ name: 'PATH', source: 'literal', value: '/usr/bin' }]
      },
      services: [
        { name: 'http', protocol: 'http', containerPort: 80 },
        { name: 'https', protocol: 'http', containerPort: 443 }
      ],
      lifecycle: { stopSignal: 'SIGTERM' },
      environments: [{ key: 'linux-amd64', os: 'linux', architecture: 'amd64' }]
    },
    ...overrides
  };
}

describe('buildProbeReference', () => {
  it('uses digest reference when digest is valid', () => {
    expect(buildProbeReference('registry.example.com/app', VALID_DIGEST)).toBe(
      `registry.example.com/app@sha256:${VALID_DIGEST}`
    );
  });

  it('falls back to repository:tag when digest is empty', () => {
    expect(buildProbeReference('registry.example.com/app', '', '1.27')).toBe(
      'registry.example.com/app:1.27'
    );
  });

  it('strips leading colon from probe tag', () => {
    expect(buildProbeReference('registry.example.com/app', '', ':latest')).toBe(
      'registry.example.com/app:latest'
    );
  });

  it('returns repository alone when digest invalid and no tag', () => {
    expect(buildProbeReference('registry.example.com/app', '0'.repeat(64), '')).toBe(
      'registry.example.com/app'
    );
  });
});

describe('summarizeInspection', () => {
  it('summarizes ports, entrypoint, and architecture', () => {
    expect(summarizeInspection(inspection())).toEqual({
      portCount: 2,
      hasEntrypoint: true,
      architecture: 'amd64'
    });
  });
});

describe('applyResolvedImage', () => {
  it('sets immutable image ref from suggestions', () => {
    const next = applyResolvedImage(
      baseManifest({ image: { ref: 'registry.example.com/app' } }),
      inspection()
    );
    expect(next.spec.image.ref).toBe(`registry.example.com/app@sha256:${VALID_DIGEST}`);
  });
});

describe('applyProcessDefaults', () => {
  it('sets entrypoint and working directory without touching environment', () => {
    const next = applyProcessDefaults(baseManifest(), inspection());
    expect(next.spec.process.useImageDefaults).toBe(false);
    expect(next.spec.process.entrypoint).toEqual(['/entrypoint.sh']);
    expect(next.spec.process.arguments).toEqual(['serve']);
    expect(next.spec.process.workingDirectory).toBe('/app');
    expect(next.spec.process.environment).toEqual([
      { name: 'MODE', source: 'literal', value: 'test' }
    ]);
  });
});

describe('applyServicePorts', () => {
  it('merges missing ports without clobbering existing services', () => {
    const next = applyServicePorts(baseManifest(), inspection());
    expect(next.spec.services).toHaveLength(3);
    expect(next.spec.services.find((service) => service.containerPort === 14200)?.name).toBe('ui');
    expect(next.spec.services.filter((service) => service.primary)).toHaveLength(1);
  });

  it('replaces placeholder 8080/http service from first suggestion', () => {
    const manifest = baseManifest({
      services: [
        {
          name: 'http',
          protocol: 'http',
          containerPort: 8080,
          primary: true,
          required: true,
          webSocket: false
        }
      ]
    });
    const next = applyServicePorts(manifest, inspection());
    expect(next.spec.services[0]).toMatchObject({
      name: 'workspace',
      containerPort: 80,
      primary: true,
      readiness: { kind: 'tcp' }
    });
    expect(next.spec.services).toHaveLength(2);
  });
});

describe('applyEnvironmentArch', () => {
  it('updates first environment key and architecture', () => {
    const next = applyEnvironmentArch(
      baseManifest({
        environments: [
          {
            key: 'linux-arm64',
            os: 'linux',
            architecture: 'arm64',
            runtimeAPI: 'docker>=1.44',
            cgroupMode: 'any'
          }
        ]
      }),
      inspection({
        suggestions: {
          ...inspection().suggestions,
          environments: [{ key: 'linux-amd64', os: 'linux', architecture: 'amd64' }]
        }
      })
    );
    expect(next.spec.environments[0]).toMatchObject({
      key: 'linux-amd64',
      architecture: 'amd64',
      os: 'linux'
    });
  });
});

describe('applyAllImageSuggestionsExceptEnv', () => {
  it('chains image, process, services, and architecture applies', () => {
    const next = applyAllImageSuggestionsExceptEnv(baseManifest(), inspection());
    expect(next.spec.image.ref).toContain('@sha256:');
    expect(next.spec.process.useImageDefaults).toBe(false);
    expect(next.spec.services.length).toBeGreaterThan(1);
    expect(next.spec.process.environment).toEqual([
      { name: 'MODE', source: 'literal', value: 'test' }
    ]);
  });

  it('declares a compatibility bootstrap for images that start as root', () => {
    const inspected = inspection();
    inspected.config.user = '';
    const next = applyImageRuntimeIdentity(baseManifest(), inspected);
    expect(next.spec.security.bootstrap).toEqual({ uid: 0, gid: 0 });
    expect(next.spec.security.dropBeforeWorkload).toBe(true);
    expect(next.spec.security.capabilityAdd).toEqual([
      'CHOWN',
      'DAC_OVERRIDE',
      'FOWNER',
      'SETUID',
      'SETGID'
    ]);
  });

  it('preserves an explicit registered-package process contract', () => {
    const manifest = baseManifest();
    manifest.spec.process = {
      useImageDefaults: false,
      entrypoint: ['/opt/runtime/entrypoint'],
      arguments: ['serve']
    };
    const next = applyAllImageSuggestionsExceptEnv(manifest, inspection());
    expect(next.spec.process).toEqual(manifest.spec.process);
  });
});
