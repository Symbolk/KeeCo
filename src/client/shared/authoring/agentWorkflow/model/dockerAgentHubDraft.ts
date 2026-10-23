import { localizedText } from '@keeco/contracts';
import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import {
  AGENT_GRAPH_SCHEMA_VERSION,
  NODE_KIND_VERSION,
  parseAgentSpec,
  type AgentSpec,
  type ValueSchema
} from '@keeco/shared/agent-lifecycle';
import type {
  SandboxPackageManifest,
  SandboxRuntimePackageDraft,
  SandboxRuntimePackageImageInspection
} from '@keeco/shared/api';
import { createCatalogNode } from './agentDraftFactory';
import {
  parseImageRef,
  validateImageDigest,
  validateImageRepository
} from './sandboxManifestImage';

const ARTIFACT_DEPENDENCY_ID = 'artifact-runtime';
const PRIMARY_SERVICE_NAME = 'workspace';
export const RUNTIME_PACKAGE_KEY_LABEL = 'io.tlaic.sandbox.package.key';

/** Read the generic runtime-package identity advertised by an OCI image. */
export function runtimePackageKeyFromInspection(
  inspection: SandboxRuntimePackageImageInspection
): string | undefined {
  const key = inspection.config.labels[RUNTIME_PACKAGE_KEY_LABEL]?.trim().toLowerCase();
  if (!key || !/^[a-z0-9](?:[a-z0-9.-]{0,62}[a-z0-9])?$/.test(key)) return undefined;
  return key;
}

/** Digest body from an immutable `repo@sha256:<hex>` reference, or empty. */
export function ociReferenceDigest(imageReference: string): string {
  const { digest } = parseImageRef(imageReference);
  return digest ? digest.toLowerCase() : '';
}

/** Current AgentSpec artifact dependency digest (`sha256:<hex>`), if present. */
export function artifactDependencyDigest(spec: AgentSpec): string | undefined {
  return spec.dependencyRequirements.find(
    (dependency) => dependency.id === ARTIFACT_DEPENDENCY_ID || dependency.kind === 'artifact'
  )?.revisionDigest;
}

/** Keep AgentSpec artifact dependency aligned with an immutable OCI digest reference. */
export function withArtifactRevisionDigest(spec: AgentSpec, imageReference: string): AgentSpec {
  const digest = ociReferenceDigest(imageReference);
  if (!digest) return spec;
  const revisionDigest = `sha256:${digest}`;
  const next = structuredClone(spec);
  const existing = next.dependencyRequirements.find(
    (dependency) => dependency.id === ARTIFACT_DEPENDENCY_ID || dependency.kind === 'artifact'
  );
  if (existing) {
    existing.revisionDigest = revisionDigest;
    return next;
  }
  next.dependencyRequirements = [
    ...next.dependencyRequirements,
    { id: ARTIFACT_DEPENDENCY_ID, kind: 'artifact', revisionDigest }
  ];
  return next;
}

/**
 * Applies a catalog-backed runtime package to the image selected in OCI Studio.
 * Product differences stay in package data; the UI never branches on a package name.
 */
export function applyRegisteredPackageBaseline(
  baseline: SandboxRuntimePackageDraft,
  input: DockerAgentHubDraftInput
): SandboxPackageManifest {
  const manifest = structuredClone(baseline.manifest);
  Object.assign(manifest.metadata, assetLocalization(input));
  manifest.metadata.name = assetLocalization(input).name ?? {};
  delete manifest.metadata.displayName;
  manifest.metadata.description = assetLocalization(input).description ?? input.description;
  manifest.spec.image.ref = input.imageReference.trim().toLowerCase();
  return manifest;
}

/** Keep the Agent workspace route aligned with the package's declared primary service. */
export function withPrimaryArtifactService(
  spec: AgentSpec,
  manifest: SandboxPackageManifest
): AgentSpec {
  const primaryService =
    manifest.spec.services.find((service) => service.primary) ?? manifest.spec.services[0];
  if (!primaryService?.name.trim()) return spec;
  const serviceName = primaryService.name.trim();
  const next = structuredClone(spec);
  for (const node of next.graph.nodes) {
    if (node.kind === 'ArtifactExecution' && node.config.artifactExecution) {
      node.config.artifactExecution.serviceName = serviceName;
    }
  }
  next.experience.surfaces = next.experience.surfaces.map((surface) =>
    surface.kind === 'workspace' ? { ...surface, serviceName } : surface
  );
  return next;
}

const EMPTY_OBJECT_SCHEMA: ValueSchema = {
  type: 'object',
  enum: [],
  properties: [],
  required: []
};

export interface DockerAgentHubDraftInput extends Omit<AssetLocalization, 'name' | 'description'> {
  key: string;
  name: import('@keeco/contracts').AssetText;
  description: import('@keeco/contracts').AssetText;
  imageReference: string;
}

export interface DockerImageSourceInput {
  repository: string;
  version?: string;
}

export function createDockerImageSourceReference(input: DockerImageSourceInput): {
  reference?: string;
  error?: string;
} {
  const repository = input.repository.trim().toLowerCase();
  const version = input.version?.trim().toLowerCase() || 'latest';
  if (!repository) return { error: '请输入镜像地址' };
  if (repository.includes('://') || /\s/.test(repository)) {
    return { error: '镜像地址不应包含协议或空格' };
  }
  if (repository.includes('@')) {
    return { error: '镜像地址只填写仓库路径，摘要由平台自动解析' };
  }
  const lastSegment = repository.slice(repository.lastIndexOf('/') + 1);
  if (lastSegment.includes(':')) {
    return { error: '请将镜像版本填写到“版本”字段' };
  }
  if (
    !/^[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[0-9]+(?:\/[a-z0-9]+(?:[._/-][a-z0-9]+)*)?)?$/.test(
      repository
    )
  ) {
    return { error: '镜像地址格式不正确' };
  }
  if (!/^[\w][\w.-]{0,127}$/.test(version)) {
    return { error: '镜像版本格式不正确' };
  }
  return { reference: `${repository}:${version}` };
}

export function validateDockerAgentImageReference(value: string): string | undefined {
  const { repository, digest } = parseImageRef(value);
  return validateImageRepository(repository) || validateImageDigest(digest);
}

export function createDockerAgentSpec(input: DockerAgentHubDraftInput): AgentSpec {
  const image = parseImageRef(input.imageReference);
  const digest = `sha256:${image.digest.toLowerCase()}`;
  const start = createCatalogNode('Start', 'start');
  start.outputs = [{ name: 'request', schemaRef: '#/schemas/LaunchRequest' }];

  const artifact = createCatalogNode('ArtifactExecution', 'run-artifact');
  artifact.kindVersion = NODE_KIND_VERSION;
  artifact.inputs = [
    {
      name: 'request',
      schemaRef: '#/schemas/LaunchRequest',
      expression: { kind: 'ref', ref: { reference: 'start.request' } }
    }
  ];
  artifact.outputs = [{ name: 'result', schemaRef: '#/schemas/ArtifactRuntimeResult' }];
  artifact.config = {
    artifactExecution: {
      artifactDependencyId: ARTIFACT_DEPENDENCY_ID,
      serviceName: PRIMARY_SERVICE_NAME,
      configuration: []
    }
  };

  const end = createCatalogNode('End', 'end');
  end.inputs = [
    {
      name: 'result',
      schemaRef: '#/schemas/ArtifactRuntimeResult',
      expression: { kind: 'ref', ref: { reference: 'run-artifact.result' } }
    }
  ];

  return parseAgentSpec({
    apiVersion: 'agent.tlaic.io/v1alpha1',
    kind: 'Agent',
    metadata: {
      ...assetLocalization(input),
      key: input.key,
      name: assetLocalization(input).name ?? localizedText(input.name).trim(),
      description: assetLocalization(input).description ?? localizedText(input.description).trim(),
      tags: ['artifact', 'sandbox', 'agenthub', 'oci-studio']
    },
    interface: {
      inputSchemaRef: '#/schemas/LaunchRequest',
      outputSchemaRef: '#/schemas/ArtifactRuntimeResult'
    },
    graph: {
      schemaVersion: AGENT_GRAPH_SCHEMA_VERSION,
      entryNodeId: start.id,
      nodes: [start, artifact, end],
      controlEdges: [
        {
          from: { nodeId: start.id, port: 'success' },
          to: { nodeId: artifact.id, port: 'control' }
        },
        {
          from: { nodeId: artifact.id, port: 'success' },
          to: { nodeId: end.id, port: 'control' }
        }
      ],
      schemas: [
        { name: 'LaunchRequest', schema: structuredClone(EMPTY_OBJECT_SCHEMA) },
        { name: 'ArtifactRuntimeResult', schema: structuredClone(EMPTY_OBJECT_SCHEMA) }
      ],
      limits: { maxNodeRuns: 1, maxWallTimeSeconds: 300 }
    },
    instructions: {
      system: '启动已准入的不可变 Docker 智能体制品。',
      guardrails: ['只运行当前发布绑定的制品修订。', '只暴露运行声明中明确配置的服务。']
    },
    pluginBindings: [],
    stateContract: { slots: [] },
    triggerContract: {
      triggers: [{ id: 'launch', kind: 'manual', inputSchemaRef: '#/schemas/LaunchRequest' }]
    },
    executionRequirements: {
      maxWallTimeSeconds: 300,
      maxNodeRuns: 1,
      networkPolicy: 'declared',
      sandbox: true
    },
    experience: {
      surfaces: [
        {
          id: 'workspace',
          kind: 'workspace',
          title: localizedText(input.name).trim(),
          serviceName: PRIMARY_SERVICE_NAME,
          path: '/'
        }
      ]
    },
    evaluationPolicy: { requiredSuites: ['artifact-supply-chain'] },
    observabilityPolicy: {
      traceLevel: 'execution',
      logRetentionDays: 30,
      metrics: ['latency']
    },
    dependencyRequirements: [
      { id: ARTIFACT_DEPENDENCY_ID, kind: 'artifact', revisionDigest: digest }
    ]
  });
}

export function createDockerPackageManifest(
  input: DockerAgentHubDraftInput
): SandboxPackageManifest {
  return {
    apiVersion: 'sandbox.tlaic.io/v1alpha1',
    kind: 'AgentRuntimePackage',
    metadata: {
      ...assetLocalization(input),
      key: input.key,
      version: '0.1.0',

      description: assetLocalization(input).description ?? localizedText(input.description).trim()
    },
    spec: {
      image: { ref: input.imageReference.trim().toLowerCase() },
      process: { useImageDefaults: true, environment: [] },
      services: [
        {
          name: PRIMARY_SERVICE_NAME,
          protocol: 'http',
          containerPort: 8080,
          primary: true,
          required: true,
          webSocket: false,
          readiness: { kind: 'tcp', timeoutSeconds: 2 }
        }
      ],
      storage: [],
      initialization: [],
      configuration: { strategy: 'merge', atomicWrite: true, changeImpact: 'restart' },
      operatorConfig: [],
      configProjection: [],
      lifecycle: {
        stopSignal: 'SIGTERM',
        startupGraceSeconds: 180,
        stopDeadlineSeconds: 30,
        preserveDataOnRestart: true,
        preserveDataOnReplace: true,
        preserveDataOnRollback: true
      },
      resources: {
        cpuUnits: 1,
        memoryMB: 1024,
        pidsLimit: 256,
        ephemeralStorageMB: 1024
      },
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
          cgroupMode: 'any',
          dnsRequired: true
        }
      ]
    }
  };
}
