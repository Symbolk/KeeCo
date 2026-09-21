import { describe, expect, it } from 'vitest';
import { resolveManifestPointer } from './sandboxManifestPointers';

describe('resolveManifestPointer', () => {
  it('maps image, declaration, resources, and environment pointers', () => {
    expect(resolveManifestPointer('/spec/image/ref').tab).toBe('image');
    expect(resolveManifestPointer('/metadata/version').field).toBe('metadata.version');
    expect(resolveManifestPointer('/spec/environments/0/architecture').tab).toBe('image');
    expect(resolveManifestPointer('/spec/services/1/name').tab).toBe('declaration');
    expect(resolveManifestPointer('/spec/process/entrypoint').field).toBe(
      'spec.process.entrypoint'
    );
    expect(resolveManifestPointer('/spec/resources/memoryMB').tab).toBe('resources');
    expect(resolveManifestPointer('/spec/security/capabilityAdd/0').tab).toBe('resources');
    expect(resolveManifestPointer('/spec/process/environment/0/name').tab).toBe('environment');
    expect(resolveManifestPointer('/spec/operatorConfig/1/type').tab).toBe('environment');
  });
});
