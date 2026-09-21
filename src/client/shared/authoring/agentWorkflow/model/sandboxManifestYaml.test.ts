import { describe, expect, it } from 'vitest';
import { serializeManifestYaml } from './sandboxManifestYaml';

describe('serializeManifestYaml', () => {
  it('round-trips supported shapes into stable YAML text', () => {
    const yaml = serializeManifestYaml({
      apiVersion: 'sandbox.tlaic.io/v1alpha1',
      kind: 'AgentRuntimePackage',
      metadata: {
        key: 'generic-http',
        version: '1.0.0',
        displayName: 'Generic HTTP'
      },
      spec: {
        image: {
          ref: 'registry.example.com/sandbox/generic-http@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
        },
        process: {
          useImageDefaults: true,
          arguments: ['--port', '14200'],
          environment: [
            { name: 'MODE', source: 'literal', value: 'true' },
            { name: 'BOUND', source: 'systemService', binding: 'model-egress' }
          ]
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
        resources: {
          cpuUnits: 1,
          memoryMB: 128,
          pidsLimit: 64,
          ephemeralStorageMB: 64
        },
        flags: {
          enabled: false,
          nested: {}
        },
        emptyList: [],
        note: 'needs: quotes'
      }
    });

    expect(yaml).toContain('apiVersion: sandbox.tlaic.io/v1alpha1');
    expect(yaml).toContain('kind: AgentRuntimePackage');
    expect(yaml).toContain('useImageDefaults: true');
    expect(yaml).toContain('enabled: false');
    expect(yaml).toContain('containerPort: 14200');
    expect(yaml).toContain('- "--port"');
    expect(yaml).toContain('- name: MODE');
    expect(yaml).toContain('value: "true"');
    expect(yaml).toContain('emptyList: []');
    expect(yaml).toContain('nested: {}');
    expect(yaml).toContain('note: "needs: quotes"');
    expect(yaml.endsWith('\n')).toBe(true);
  });
});
