import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import { createDockerPackageManifest } from './dockerAgentHubDraft';
import {
  applyRuntimeDefinition,
  normalizeResourceProfileChange,
  runtimeDefinitionFromManifest,
  runtimeDefinitionSchema
} from './runtimeDefinition';

const manifest = () =>
  createDockerPackageManifest({
    key: 'sample-runtime',
    name: 'Sample Runtime',
    description: 'runtime definition fixture',
    imageReference: `registry.example.com/agents/sample@sha256:${'a'.repeat(64)}`
  });

describe('runtimeDefinition', () => {
  it('round-trips the unified form through the runtime package manifest', () => {
    const base = manifest();
    const values = runtimeDefinitionFromManifest(base);
    values.process.useImageDefaults = false;
    values.process.entrypoint = '/app/server';
    values.process.arguments = '--port\n9090';
    values.environment = [{ name: 'LOG_LEVEL', value: 'info' }];
    values.operatorConfig = [
      {
        name: 'API_TOKEN',
        type: 'string',
        required: true,
        sensitive: true
      }
    ];
    values.service.containerPort = 9090;
    values.service.webSocket = true;
    values.service.webSocketPath = '/socket';
    values.storage.persistence = 'persistent';
    values.storage.mountPath = '/data';
    values.storage.initialDirectories = ['/data/config'];
    values.isolation.profile = 'strong';

    const next = applyRuntimeDefinition(base, values);

    expect(next.spec.process.entrypoint).toEqual(['/app/server']);
    expect(next.spec.process.arguments).toEqual(['--port', '9090']);
    expect(next.spec.process.environment).toEqual([
      { name: 'LOG_LEVEL', source: 'literal', value: 'info' }
    ]);
    expect(next.spec.operatorConfig?.[0]).toMatchObject({
      name: 'API_TOKEN',
      sensitive: true,
      changeImpact: 'restart'
    });
    expect(next.spec.services[0]).toMatchObject({
      containerPort: 9090,
      webSocket: true,
      transport: { kind: 'websocket', path: '/socket', timeoutSeconds: 5 }
    });
    expect(next.spec.storage?.[0].mountPath).toBe('/data');
    expect(next.spec.initialization).toEqual([
      {
        id: 'data-v1',
        kind: 'ensureDirectories',
        targetPaths: ['/data', '/data/config'],
        revision: '1'
      }
    ]);
    expect(next.spec.environments[0]?.filesystemFeatures).toEqual(
      expect.arrayContaining(['atomic-rename', 'posix-owner-mode'])
    );
    expect(next.spec.security).toMatchObject({
      readOnlyRootFS: true,
      userNamespace: true,
      capabilityDrop: ['ALL'],
      capabilityAdd: []
    });
  });

  it('maps compatible mode to a declared bootstrap identity', () => {
    const base = manifest();
    const values = runtimeDefinitionFromManifest(base);
    values.isolation.profile = 'compatible';
    const next = applyRuntimeDefinition(base, values);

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

  it('is valid against the JSON Schema and applies selected resource presets', () => {
    const values = runtimeDefinitionFromManifest(manifest());
    const updated = normalizeResourceProfileChange(values, {
      ...values,
      resources: { ...values.resources, profile: 'compute' }
    });
    const validate = new Ajv({ allErrors: true, strict: false }).compile(runtimeDefinitionSchema);

    expect(updated.resources.cpuUnits).toBeGreaterThan(values.resources.cpuUnits);
    expect(validate(updated), validate.errors?.map((error) => error.message).join(';')).toBe(true);
  });
});
