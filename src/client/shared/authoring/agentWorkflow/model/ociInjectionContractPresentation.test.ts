import { describe, expect, it } from 'vitest';
import { createDockerPackageManifest } from './dockerAgentHubDraft';
import { buildOciInjectionReceivers } from './ociInjectionContractPresentation';

const digest = `sha256:${'a'.repeat(64)}`;

function manifest() {
  return createDockerPackageManifest({
    key: 'contract-preview',
    name: 'Contract preview',
    description: '',
    imageReference: `registry.example.com/agent@${digest}`
  });
}

describe('OCI injection contract presentation', () => {
  it('presents every declared config file as an independent receiving location', () => {
    const input = manifest();
    input.spec.configProjection = [
      {
        name: '智能体主配置',
        contentTypes: ['environment'],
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

    const receivers = buildOciInjectionReceivers(input);

    expect(receivers).toHaveLength(2);
    expect(receivers.map(({ location }) => location)).toEqual([
      '/workspace/.agent/settings.json',
      '/workspace/.agent/mcp.json'
    ]);
    expect(receivers[0]).toMatchObject({
      label: '智能体主配置',
      contentTypes: ['environment']
    });
    expect(receivers[1]?.mappings[0]).toMatchObject({
      label: '插件、技能与工具',
      assembly: '按名称合并'
    });
  });

  it('groups runtime-filled environment slots and masks credentials in previews', () => {
    const input = manifest();
    input.spec.process.environment = [
      { name: 'OPENAI_BASE_URL', source: 'modelEgress', binding: 'baseURL' },
      { name: 'OPENAI_API_KEY', source: 'modelEgress', binding: 'apiKey' },
      { name: 'OPENAI_MODEL', source: 'modelEgress', binding: 'defaultModel' }
    ];

    const [receiver] = buildOciInjectionReceivers(input);

    expect(receiver?.kind).toBe('environment');
    expect(receiver?.mappings).toHaveLength(3);
    expect(receiver?.preview).toMatchObject({ OPENAI_API_KEY: '********' });
    expect(JSON.stringify(receiver?.preview)).not.toContain('api-key');
  });

  it('presents the plugin gateway as the plugin, skill and tool injection mapping', () => {
    const input = manifest();
    input.spec.process.environment = [
      {
        name: 'TLAIC_PLUGIN_EGRESS',
        source: 'systemService',
        binding: 'plugin-egress'
      }
    ];

    const [receiver] = buildOciInjectionReceivers(input);

    expect(receiver?.mappings[0]).toMatchObject({
      label: '插件、技能与工具',
      target: 'TLAIC_PLUGIN_EGRESS',
      assembly: '运行时填充'
    });
  });
});
