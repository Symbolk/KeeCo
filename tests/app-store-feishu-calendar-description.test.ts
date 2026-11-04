import { expect, it } from 'vitest';
import {
  feishuAppDescription,
  nativeAppStoreDescriptions,
  nativeAppStoreDescriptionHistory
} from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import { descriptionDigest } from '@keeco/app-store';

it('adds explicit calendar selection in a forward revision without rewriting retained releases or claiming readiness', () => {
  const history = nativeAppStoreDescriptionHistory().filter(
    (value) => value.sourceKey === 'feishu'
  );
  const prior = history.find((value) => value.revision === '2026.11.02.1')!;
  expect(prior.version.artifactDigest).toBe(
    'sha256:ed8016d4847847891c1646e0024c57d0524b4f7fcb0f2a07d7445526271eb061'
  );
  expect(descriptionDigest(prior.artifact)).toBe(prior.version.artifactDigest);
  const current = history.find((value) => value.revision === '2026.11.02.2')!;
  expect(current.revision).toBe('2026.11.02.2');
  expect(current.predecessor).toBe(prior.revision);
  expect(current.version.manifest).toEqual({
    ...prior.version.manifest,
    configuration: [
      { key: 'credential', kind: 'secret-reference', required: true },
      { key: 'calendarIds', kind: 'string-list', required: false }
    ]
  });
  expect(descriptionDigest(current.artifact)).toBe(current.version.artifactDigest);
  expect(JSON.parse(current.artifact)).toMatchObject({
    hostPreparation: 'pending',
    runtimeHealth: false
  });
  const install = history.find((value) => value.revision === '2026.11.02.3')!;
  expect(install.predecessor).toBe(current.revision);
  expect(install.revision).toBe('2026.11.02.3');
  expect(install.version.manifest.hosts).toEqual(['desktop']);
  expect(install.version.manifest.configuration).toEqual(current.version.manifest.configuration);
  expect(descriptionDigest(install.artifact)).toBe(install.version.artifactDigest);
  expect(current.version.artifactDigest).toBe(
    'sha256:d13ddfe7513ebf8349ef8c3f1a0c601f4284f780bd0fd244a9261f1e44062b7f'
  );
  expect(JSON.parse(install.artifact)).toMatchObject({
    hostPreparation: 'desktop-installation-v1',
    runtimeHealth: false,
    permissionIntegration: 'pending'
  });
  const setup = history.find((value) => value.revision === '2026.11.03.1')!;
  expect(setup.predecessor).toBe(install.revision);
  expect(setup.version.manifest.configuration).toEqual([
    { key: 'credential', kind: 'secret-reference', required: true },
    { key: 'calendarIds', kind: 'string-list', required: false, configureAt: 'usage' }
  ]);
  expect(descriptionDigest(setup.artifact)).toBe(setup.version.artifactDigest);
  const binding = history.find((value) => value.revision === '2026.11.03.2')!;
  expect(binding.predecessor).toBe(setup.revision);
  expect(binding.version.manifest.configuration).toEqual([
    ...setup.version.manifest.configuration!,
    {
      key: 'applicationCredential',
      kind: 'secret-reference',
      required: false,
      configureAt: 'usage'
    }
  ]);
  const writes = feishuAppDescription();
  expect(writes.predecessor).toBe(binding.revision);
  expect(writes.version.manifest.configuration).toEqual(binding.version.manifest.configuration);
  expect(
    binding.version.manifest.capabilities.find((entry) => entry.key === 'calendar')?.operations
  ).toEqual(['list-calendars', 'read-events']);
  expect(
    writes.version.manifest.capabilities.find((entry) => entry.key === 'calendar')?.operations
  ).toEqual(['list-calendars', 'read-events', 'update-event', 'delete-event']);
  expect(writes.version.manifest.permissions).toEqual(binding.version.manifest.permissions);
  expect(history.at(-1)).toEqual(writes);
  expect(nativeAppStoreDescriptions().find((value) => value.sourceKey === 'feishu')).toEqual(
    writes
  );
});
