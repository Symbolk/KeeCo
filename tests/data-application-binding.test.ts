import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { StandardActor } from '@keeco/plugin-platform';
import {
  dataApplicationContextOf,
  dataApplicationEntry,
  validateDataApplicationBinding
} from '../apps/api/src/local-data-application-binding.js';

const binding = () => ({
  applicationInstallationId: newEntityId(),
  itemId: newEntityId(),
  versionId: newEntityId(),
  artifactDigest: `sha256:${'c'.repeat(64)}`,
  dataScopeInstallationId: newEntityId()
});

it('seals the actual application version while retaining the migrated data scope', () => {
  const source = binding();
  const entry = dataApplicationEntry(source, ['data.read']);
  expect(entry.version).toBe(source.artifactDigest);
  expect(dataApplicationContextOf(entry)).toEqual(source);
  expect(entry.selection.operations).toEqual(['data.read']);
  expect((entry.entry.config as Record<string, unknown>).context).toBeUndefined();
  source.dataScopeInstallationId = newEntityId();
  expect(dataApplicationContextOf(entry)?.dataScopeInstallationId).not.toBe(
    source.dataScopeInstallationId
  );
});

it.each(['version', 'id', 'name'] as const)(
  'rejects mismatched sealed %s instead of falling back to legacy binding',
  (field) => {
    const entry = dataApplicationEntry(binding(), ['data.read']);
    const changed =
      field === 'version'
        ? { ...entry, version: `sha256:${'d'.repeat(64)}` }
        : { ...entry, entry: { ...entry.entry, [field]: 'unrelated' } };
    expect(() => dataApplicationContextOf(changed)).toThrow('data_application_binding_invalid');
  }
);

it('rejects a malformed native binding and leaves historical standard contexts recognizable', () => {
  const entry = dataApplicationEntry(binding(), ['data.read']);
  const malformed = {
    ...entry,
    entry: {
      ...entry.entry,
      config: { dataApplication: {}, context: { installationId: newEntityId() } }
    }
  };
  expect(() => dataApplicationContextOf(malformed)).toThrow('data_application_binding_invalid');
  const legacy = {
    ...entry,
    entry: { ...entry.entry, config: { context: { installationId: newEntityId() } } }
  };
  expect(dataApplicationContextOf(legacy)).toBeNull();
});

it('revalidates an already sealed version when resolving the newest version is unavailable', async () => {
  const original = binding();
  const entry = dataApplicationEntry(original, ['data.read']);
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  let currentLookups = 0;
  let assertions = 0;
  const port = {
    resolve: async () => {
      currentLookups++;
      throw new Error('newest_version_preparing');
    },
    assert: async (currentActor: StandardActor, sealed: typeof original) => {
      expect(currentActor).toEqual(actor);
      expect(sealed).toEqual(original);
      assertions++;
    },
    withCommit: async <T>(who: StandardActor, sealed: typeof original, task: () => Promise<T>) => {
      await port.assert(who, sealed);
      return task();
    }
  };
  expect(await validateDataApplicationBinding(port, actor, entry)).toEqual(original);
  expect(currentLookups).toBe(0);
  expect(assertions).toBe(1);
});
