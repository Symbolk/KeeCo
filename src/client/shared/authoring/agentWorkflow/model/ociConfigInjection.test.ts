import { describe, expect, it } from 'vitest';
import { createDockerAgentSpec, createDockerPackageManifest } from './dockerAgentHubDraft';
import {
  applyOciConfigInjection,
  assignPlaceholder,
  displayPlaceholder,
  findClickableScalars,
  invalidPlaceholderKeys,
  OCI_VALUE_KEYS,
  ociConfigInjectionIssues,
  placeholderFor,
  previewInjectedContent,
  previewValueSamples,
  staleAgentPlaceholderIssues
} from './ociConfigInjection';

const digest = (value: string) => `sha256:${value.repeat(64)}`;

function packageWithWorkspace() {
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
  return manifest;
}

describe('OCI config injection authoring', () => {
  it('lets the user point at a YAML value instead of typing a path', () => {
    const content = `models:
  default:
    provider:
      base_url: http://localhost:11434/v1
      api_key: sk-changeme
`;
    const scalars = findClickableScalars(content);
    const baseUrl = scalars.find((item) => item.path === 'models.default.provider.base_url');
    expect(baseUrl?.value).toBe('http://localhost:11434/v1');
    const next = assignPlaceholder(content, baseUrl!, OCI_VALUE_KEYS.modelBaseUrl);
    expect(next).toContain(`base_url: ${placeholderFor(OCI_VALUE_KEYS.modelBaseUrl)}`);
    expect(
      findClickableScalars(next).find((item) => item.path === 'models.default.provider.base_url')
        ?.assignedKey
    ).toBe(OCI_VALUE_KEYS.modelBaseUrl);
  });

  it('keeps JSON quotes when placing a value', () => {
    const content = `{
  "baseUrl": "http://localhost:11434/v1"
}
`;
    const scalar = findClickableScalars(content).find((item) => item.path === 'baseUrl');
    expect(scalar?.quoted).toBe(true);
    const next = assignPlaceholder(content, scalar!, OCI_VALUE_KEYS.modelBaseUrl);
    expect(next).toContain(`"baseUrl": "${placeholderFor(OCI_VALUE_KEYS.modelBaseUrl)}"`);
  });

  it('rejects unknown placeholders and missing required uses', () => {
    const manifest = applyOciConfigInjection(packageWithWorkspace(), {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [
        {
          path: '/workspace/config.yaml',
          content: 'url: {{ .Values.not.a.thing }}\n',
          source: 'paste'
        }
      ],
      includeTools: false
    });
    const issues = ociConfigInjectionIssues(
      manifest,
      createDockerAgentSpec({
        key: 'oci-agent',
        name: 'OCI Agent',
        description: '',
        imageReference: `registry.example.com/oci-agent@${digest('a')}`
      })
    );
    expect(issues.some((issue) => issue.includes('不是可用变量'))).toBe(true);
    expect(invalidPlaceholderKeys('url: {{ .Values.not.a.thing }}\n')).toEqual([
      'values.not.a.thing'
    ]);
    expect(invalidPlaceholderKeys('url: ${values.model.baseUrl}\n')).toEqual([]);
    expect(placeholderFor(OCI_VALUE_KEYS.modelBaseUrl)).toBe('{{ .Values.model.baseUrl }}');
    expect(displayPlaceholder('{{ .Values.agent.imageEntrypoint }}')).toBe('agent.imageEntrypoint');
    expect(displayPlaceholder(OCI_VALUE_KEYS.modelBaseUrl)).toBe('model.baseUrl');
  });

  it('is complete when only the default environment variables are present', () => {
    const manifest = applyOciConfigInjection(packageWithWorkspace(), {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [],
      includeTools: false
    });
    expect(
      ociConfigInjectionIssues(
        manifest,
        createDockerAgentSpec({
          key: 'oci-agent',
          name: 'OCI Agent',
          description: '',
          imageReference: `registry.example.com/oci-agent@${digest('a')}`
        })
      )
    ).toEqual([]);
    expect(manifest.spec.process.environment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'OPENAI_BASE_URL',
          source: 'modelEgress',
          binding: 'baseURL'
        }),
        expect.objectContaining({
          name: 'OPENAI_API_KEY',
          source: 'modelEgress',
          binding: 'apiKey'
        })
      ])
    );
  });

  it('creates a writable mount when a config file is added to a package without storage', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    const manifest = applyOciConfigInjection(
      createDockerPackageManifest({
        key: 'oci-agent',
        name: 'OCI Agent',
        description: '',
        imageReference: `registry.example.com/oci-agent@${digest('a')}`
      }),
      {
        environmentNames: {
          baseUrl: 'OPENAI_BASE_URL',
          apiKey: 'OPENAI_API_KEY',
          defaultModel: 'OPENAI_MODEL'
        },
        files: [
          {
            path: '/workspace/config.yaml',
            content: `url: ${placeholderFor(OCI_VALUE_KEYS.modelBaseUrl)}\n`,
            source: 'paste'
          }
        ],
        includeTools: false
      }
    );
    expect(manifest.spec.storage?.some((slot) => slot.mountPath === '/workspace')).toBe(true);
    expect(ociConfigInjectionIssues(manifest, spec)).toEqual([]);
  });

  it('masks credentials in the write preview and flags a removed agent value', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    const manifest = packageWithWorkspace();
    manifest.spec.services = [];
    const content = `url: ${placeholderFor(OCI_VALUE_KEYS.modelApiKey)}\nport: ${placeholderFor(OCI_VALUE_KEYS.agentPort)}\n`;
    const preview = previewInjectedContent(content, previewValueSamples(spec, manifest));
    expect(preview).toContain('********');
    expect(preview).not.toContain(placeholderFor(OCI_VALUE_KEYS.modelApiKey));
    expect(staleAgentPlaceholderIssues(content, new Set())).toEqual([
      '服务端口已在运行定义中移除，这一处引用失效了'
    ]);
    const withStale = applyOciConfigInjection(manifest, {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [{ path: '/workspace/config.yaml', content, source: 'paste' }],
      includeTools: false
    });
    expect(
      ociConfigInjectionIssues(withStale, spec).some((issue) =>
        issue.includes('服务端口已在运行定义中移除')
      )
    ).toBe(true);
  });

  it('accepts custom environment variables in injected files and previews their values', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    const manifest = packageWithWorkspace();
    manifest.spec.process.environment = [
      { name: 'API_ENDPOINT', source: 'literal', value: 'https://api.example.com' }
    ];
    const content = 'endpoint: {{ .Values.env.API_ENDPOINT }}\n';
    const withFile = applyOciConfigInjection(manifest, {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [{ path: '/workspace/config.yaml', content, source: 'paste' }],
      includeTools: false
    });

    expect(ociConfigInjectionIssues(withFile, spec)).toEqual([]);
    expect(previewInjectedContent(content, previewValueSamples(spec, withFile))).toContain(
      'https://api.example.com'
    );
  });

  it('keeps plugin and skill placeholders on the agent id list instead of the package', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    spec.pluginBindings = [
      { id: 'plugin-search', pluginDependencyId: 'search', operations: ['invoke'] },
      { id: 'skill-summarize', pluginDependencyId: 'summarize', operations: ['invoke'] }
    ];
    const content = `plugins: ${placeholderFor(OCI_VALUE_KEYS.plugins)}\nskills: ${placeholderFor(OCI_VALUE_KEYS.skills)}\n`;
    const manifest = applyOciConfigInjection(packageWithWorkspace(), {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [{ path: '/workspace/config.yaml', content, source: 'paste' }],
      includeTools: true
    });
    expect('injectedValues' in manifest.spec).toBe(false);
    expect(ociConfigInjectionIssues(manifest, spec)).toEqual([]);
  });

  it('does not nag about unused model wiring', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    expect(
      ociConfigInjectionIssues(packageWithWorkspace(), spec).some((issue) =>
        /还差：|还没有放置|没有进入环境变量|没有被任何地方使用/.test(issue)
      )
    ).toBe(false);
  });

  it('rejects plugin and skill placeholders when nothing is selected', () => {
    const spec = createDockerAgentSpec({
      key: 'oci-agent',
      name: 'OCI Agent',
      description: '',
      imageReference: `registry.example.com/oci-agent@${digest('a')}`
    });
    const manifest = applyOciConfigInjection(packageWithWorkspace(), {
      environmentNames: {
        baseUrl: 'OPENAI_BASE_URL',
        apiKey: 'OPENAI_API_KEY',
        defaultModel: 'OPENAI_MODEL'
      },
      files: [
        {
          path: '/workspace/config.yaml',
          content: `plugins: ${placeholderFor(OCI_VALUE_KEYS.plugins)}\n`,
          source: 'paste'
        }
      ],
      includeTools: false
    });
    expect(
      ociConfigInjectionIssues(manifest, spec).some((issue) => issue.includes('还没有从列表里选择'))
    ).toBe(true);
  });
});
