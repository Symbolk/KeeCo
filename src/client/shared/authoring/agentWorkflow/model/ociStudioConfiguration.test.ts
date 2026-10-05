import { describe, expect, it } from 'vitest';
import { createDockerAgentSpec, createDockerPackageManifest } from './dockerAgentHubDraft';
import {
  applyOciDeploymentConfiguration,
  applyOciModelPin,
  applyOciResourceInjectionConfiguration,
  applyOciRuntimePlatformBindings,
  buildOciModelPickerOptions,
  materializeOciResourceDependencies,
  ociConfigurationIssues,
  ociRuntimeInjectionIssues,
  readOciResourceInjectionConfiguration
} from './ociStudioConfiguration';

const digest = (value: string) => `sha256:${value.repeat(64)}`;

function baseSpec() {
  return createDockerAgentSpec({
    key: 'oci-agent',
    name: 'OCI Agent',
    description: '',
    imageReference: `registry.example.com/oci-agent@${digest('a')}`
  });
}

function packageWithWritableWorkspace() {
  const manifest = createDockerPackageManifest({
    key: 'oci-agent',
    name: 'OCI Agent',
    description: '',
    imageReference: `registry.example.com/oci-agent@${digest('a')}`
  });
  manifest.spec.storage = [
    {
      slot: 'workspace',
      class: 'persistent',
      mountPath: '/workspace',
      owner: { uid: 10001, gid: 10001 },
      mode: 448,
      writer: 'workload',
      capacityMB: 1024,
      atomicWriteRequired: true
    }
  ];
  manifest.spec.initialization = [
    {
      id: 'workspace-v1',
      kind: 'ensureDirectories',
      targetPaths: ['/workspace'],
      revision: '1'
    }
  ];
  return manifest;
}

describe('OCI Studio authoritative configuration', () => {
  it('preserves an exact Skill instruction pin without requiring a plugin binding', () => {
    const skill = { id: 'skill-project-1', kind: 'skill' as const, revisionDigest: digest('e') };
    const spec = { ...baseSpec(), dependencyRequirements: [skill] };
    const materialized = materializeOciResourceDependencies(spec, { plugins: [], skills: [] });
    expect(materialized.dependencyRequirements).toContainEqual(skill);
    expect(materialized.pluginBindings).toEqual([]);
  });

  it('persists deployment placement and sandbox isolation as independent fields', () => {
    const spec = applyOciDeploymentConfiguration(baseSpec(), {
      deploymentTarget: 'kubernetes',
      sandboxProvider: 'docker'
    });
    expect(spec.executionRequirements).toMatchObject({
      deploymentTarget: 'kubernetes',
      sandboxProvider: 'docker',
      sandbox: true
    });
  });

  it('stores the catalog id on picker options and shows the model name', () => {
    expect(
      buildOciModelPickerOptions(
        [
          {
            modelCatalogId: 'B4eX5hj0sjvc',
            displayName: 'Qwen Plus',
            modelId: 'qwen-plus',
            providerName: '通义'
          }
        ],
        'b4ex5hj0sjvc'
      )
    ).toEqual([
      {
        value: 'b4ex5hj0sjvc',
        label: 'Qwen Plus',
        providerName: '通义',
        modelId: 'qwen-plus'
      }
    ]);
    expect(buildOciModelPickerOptions([], 'B4eX5hj0sjvc')).toEqual([
      { value: 'b4ex5hj0sjvc', label: '已固定模型' }
    ]);
  });

  it('pins model, plugin, skill and tool plugin revisions before construction', () => {
    let spec = applyOciModelPin(baseSpec(), {
      modelCatalogId: 'MODEL-CATALOG-1',
      revisionDigest: digest('b')
    });
    spec = {
      ...spec,
      pluginBindings: [
        { id: 'plugin-memory', pluginDependencyId: 'memory', operations: ['recall'] },
        {
          id: 'plugin-memory-write',
          pluginDependencyId: 'memory-write',
          operations: ['store']
        },
        { id: 'skill-report', pluginDependencyId: 'report', operations: ['render'] }
      ],
      dependencyRequirements: [
        ...spec.dependencyRequirements,
        { id: 'memory', kind: 'plugin', revisionDigest: digest('c') },
        { id: 'memory-write', kind: 'plugin', revisionDigest: digest('8') },
        { id: 'report', kind: 'plugin', revisionDigest: digest('d') }
      ]
    };
    spec = materializeOciResourceDependencies(spec, {
      plugins: [
        {
          installationHandle: 'plugin-installation-1',
          packageKey: 'memory-suite',
          packageVersion: '1.0.0',
          displayName: 'Memory',
          description: '',
          projectionDigest: digest('e'),
          policyReceiptDigest: digest('a'),
          componentKey: 'memory',
          componentKind: 'mcp_server',
          pluginKey: 'memory',
          definitionRevisionDigest: digest('c'),
          interfaceSchemaDigest: digest('9'),
          operations: ['recall'],
          protocol: 'mcp'
        },
        {
          installationHandle: 'plugin-installation-1',
          packageKey: 'memory-suite',
          packageVersion: '1.0.0',
          displayName: 'Memory Writer',
          description: '',
          projectionDigest: digest('e'),
          policyReceiptDigest: digest('a'),
          componentKey: 'memory-writer',
          componentKind: 'mcp_server',
          pluginKey: 'memory-write',
          definitionRevisionDigest: digest('8'),
          interfaceSchemaDigest: digest('7'),
          operations: ['store'],
          protocol: 'mcp'
        }
      ],
      skills: [
        {
          id: 'skill-project-1',
          tenantId: 'tenant-1',
          name: 'Report',
          description: '',
          status: 'active',
          latestRevisionNumber: 1,
          latestRevisionDigest: digest('f'),
          latestPublicationDigest: digest('e'),
          latestRevisionRevoked: false,
          key: 'report',
          createdAt: '',
          updatedAt: ''
        }
      ]
    });
    spec = applyOciDeploymentConfiguration(spec, {
      deploymentTarget: 'docker',
      sandboxProvider: 'opensandbox'
    });

    expect(spec.dependencyRequirements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'model-catalog-1', kind: 'model' }),
        expect.objectContaining({ id: 'plugin-installation-1', kind: 'plugin' }),
        expect.objectContaining({ id: 'skill-project-1', kind: 'skill' })
      ])
    );
    expect(ociConfigurationIssues(spec)).toEqual([]);
    expect(
      spec.dependencyRequirements.filter(
        ({ id, kind }) => id === 'plugin-installation-1' && kind === 'plugin'
      )
    ).toHaveLength(1);
  });

  it('rejects conflicting projections for components from one plugin installation', () => {
    const spec = {
      ...baseSpec(),
      pluginBindings: [
        { id: 'plugin-read', pluginDependencyId: 'read', operations: ['read'] },
        { id: 'plugin-write', pluginDependencyId: 'write', operations: ['write'] }
      ]
    };
    const plugin = {
      installationHandle: 'plugin-installation-1',
      packageKey: 'suite',
      packageVersion: '1.0.0',
      displayName: 'Suite',
      description: '',
      policyReceiptDigest: digest('a'),
      componentKind: 'mcp_server' as const,
      interfaceSchemaDigest: digest('b'),
      protocol: 'mcp' as const
    };
    expect(() =>
      materializeOciResourceDependencies(spec, {
        plugins: [
          {
            ...plugin,
            projectionDigest: digest('c'),
            componentKey: 'read',
            pluginKey: 'read',
            definitionRevisionDigest: digest('d'),
            operations: ['read']
          },
          {
            ...plugin,
            projectionDigest: digest('e'),
            componentKey: 'write',
            pluginKey: 'write',
            definitionRevisionDigest: digest('f'),
            operations: ['write']
          }
        ],
        skills: []
      })
    ).toThrow('精确版本存在冲突');
  });

  it('persists filesystem targets as data mappings instead of image adapters', () => {
    const manifest = applyOciResourceInjectionConfiguration(packageWithWritableWorkspace(), {
      modelPlacement: 'config-file',
      baseUrlEnvironment: 'IGNORED_BASE_URL',
      apiKeyEnvironment: 'IGNORED_API_KEY',
      defaultModelEnvironment: 'IGNORED_MODEL',
      modelConfigPath: '/workspace/.agent/settings.json',
      modelBaseUrlPointer: '/providers/tlaic/baseUrl',
      modelApiKeyPointer: '/providers/tlaic/apiKey',
      modelDefaultPointer: '/defaultModel',
      pluginPlacement: 'environment',
      pluginEnvironment: 'AGENT_MCP_GATEWAY',
      pluginConfigPath: '',
      pluginPointer: '/mcpServers'
    });

    expect(manifest.spec.modelEgress).toMatchObject({
      protocols: ['openai'],
      bindingProfile: 'standard-env'
    });
    expect(manifest.spec.process.environment).toContainEqual({
      name: 'AGENT_MCP_GATEWAY',
      source: 'systemService',
      binding: 'plugin-egress'
    });
    expect(manifest.spec.configProjection).toContainEqual(
      expect.objectContaining({
        targetPath: '/workspace/.agent/settings.json',
        mappings: expect.arrayContaining([
          expect.objectContaining({ source: 'exchange.gatewayBaseUrl' }),
          expect.objectContaining({ source: 'exchange.modelGatewayToken' }),
          expect.objectContaining({ source: 'exchange.defaultModel' })
        ])
      })
    );
    expect(readOciResourceInjectionConfiguration(manifest)).toMatchObject({
      modelPlacement: 'config-file',
      pluginPlacement: 'environment',
      pluginEnvironment: 'AGENT_MCP_GATEWAY'
    });
    expect(ociRuntimeInjectionIssues(manifest, true)).toEqual([]);
  });

  it('maps platform model data into image-declared environment slots', () => {
    const manifest = applyOciResourceInjectionConfiguration(packageWithWritableWorkspace(), {
      modelPlacement: 'environment',
      baseUrlEnvironment: 'AGENT_BASE_URL',
      apiKeyEnvironment: 'AGENT_API_KEY',
      defaultModelEnvironment: 'AGENT_DEFAULT_MODEL',
      modelConfigPath: '',
      modelBaseUrlPointer: '/providers/tlaic/baseUrl',
      modelApiKeyPointer: '/providers/tlaic/apiKey',
      modelDefaultPointer: '/defaultModel',
      pluginPlacement: 'config-file',
      pluginEnvironment: 'IGNORED_MCP_URL',
      pluginConfigPath: '/workspace/.agent/mcp.json',
      pluginPointer: '/mcpServers'
    });

    expect(manifest.spec.process.environment).toEqual(
      expect.arrayContaining([
        { name: 'AGENT_BASE_URL', source: 'modelEgress', binding: 'baseURL' },
        { name: 'AGENT_API_KEY', source: 'modelEgress', binding: 'apiKey' },
        { name: 'AGENT_DEFAULT_MODEL', source: 'modelEgress', binding: 'defaultModel' }
      ])
    );
    expect(readOciResourceInjectionConfiguration(manifest)).toMatchObject({
      modelPlacement: 'environment',
      baseUrlEnvironment: 'AGENT_BASE_URL',
      apiKeyEnvironment: 'AGENT_API_KEY',
      defaultModelEnvironment: 'AGENT_DEFAULT_MODEL',
      pluginPlacement: 'config-file'
    });
    expect(ociRuntimeInjectionIssues(manifest, true)).toEqual([]);
  });

  it('adds platform runtime bindings without rewriting a multi-file image contract', () => {
    const input = packageWithWritableWorkspace();
    input.spec.configProjection = [
      {
        targetPath: '/workspace/.agent/settings.json',
        format: 'json',
        strategy: 'merge',
        mappings: [
          { source: 'exchange.modelsProvider', pointer: '/models/providers/tlaic' },
          { source: 'exchange.defaultModel', pointer: '/agents/defaults/model' }
        ]
      },
      {
        targetPath: '/workspace/.agent/mcp.json',
        format: 'json',
        strategy: 'merge',
        mappings: [
          {
            source: 'exchange.plugins',
            pointer: '/mcpServers',
            merge: 'append-by-key'
          }
        ]
      }
    ];

    const manifest = applyOciRuntimePlatformBindings(input);

    expect(manifest.spec.configProjection).toEqual(input.spec.configProjection);
    expect(manifest.spec.process.environment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'TLAIC_CREDENTIAL_REF' }),
        expect.objectContaining({ name: 'TLAIC_MODEL_EGRESS' })
      ])
    );
    expect(ociRuntimeInjectionIssues(manifest, true)).toEqual([]);
  });
});
