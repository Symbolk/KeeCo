import { parseAppPackage, decodeAppPackageUpload } from '@keeco/app-store';
import { builtInApplicationPackages } from '../packages/plugins/src/composition/application-packages.js';
import { expect, it } from 'vitest';
import { DATA_APPLICATION_PERMISSIONS } from '../packages/plugins/src/builtin/data/application.js';
import {
  applicationDomain,
  applicationPolicyCapability
} from '../packages/execution-plane/src/application-permission-port.js';
import {
  nativeAppStoreDescriptions,
  nativeAppStoreDescriptionHistory
} from '../packages/plugins/src/composition/app-store-native-definitions.js';

it('declares every data policy in app.yaml without retired release definitions', () => {
  const current = builtInApplicationPackages()
    .map((entry) => parseAppPackage(decodeAppPackageUpload(entry)).definition)
    .find((entry) => entry.key === 'keeco.data')!;
  for (const capability of DATA_APPLICATION_PERMISSIONS) {
    expect(applicationDomain(capability), capability).toBe('data');
    expect(applicationPolicyCapability(capability)).toBe(capability);
  }
  expect(applicationDomain('data.unknown')).toBeUndefined();
  expect(current.permissions.map((entry) => entry.operation)).toEqual([
    ...DATA_APPLICATION_PERMISSIONS
  ]);
  expect(current.capabilities.map((entry) => entry.key)).toEqual([...DATA_APPLICATION_PERMISSIONS]);
  expect(nativeAppStoreDescriptions().some((entry) => entry.sourceKey === 'data')).toBe(false);
  expect(nativeAppStoreDescriptionHistory().some((entry) => entry.sourceKey === 'data')).toBe(
    false
  );
});

it('routes project permissions and directory reads through their own application policies', () => {
  for (const permission of [
    'projects.read',
    'projects.create',
    'projects.manage',
    'projects.files.read',
    'projects.files.write',
    'projects.execute',
    'projects.git'
  ])
    expect(applicationDomain(permission)).toBe('projects');
  for (const permission of [
    'directory.read',
    'directory.create',
    'directory.update',
    'directory.delete'
  ])
    expect(applicationDomain(permission)).toBe('directory');
  for (const capability of ['organization.people.search', 'organization.teams.search']) {
    expect(applicationPolicyCapability(capability)).toBe('directory.read');
    expect(applicationDomain(capability)).toBe('directory');
  }
  for (const capability of ['projects.unknown', 'directory.unknown', 'organization.people.delete'])
    expect(applicationDomain(capability)).toBeUndefined();
});

it('maps only the established project tool operations to their application permissions', () => {
  const operations: Record<string, string[]> = {
    read: ['search', 'read', 'materials.list', 'material.read', 'sessions.search'],
    create: ['create'],
    manage: ['update', 'archive', 'restore', 'materials.add', 'materials.remove'],
    'files.read': [
      'files.list',
      'files.read',
      'files.search',
      'files.observe',
      'process.review',
      'environment.review',
      'git.status',
      'git.diff',
      'git.log',
      'git.review'
    ],
    'files.write': [
      'files.write',
      'files.edit',
      'files.remove',
      'files.mkdir',
      'files.move',
      'files.copy',
      'files.remove_node'
    ],
    execute: ['process.run', 'environment.prepare'],
    git: [
      'git.commit',
      'git.index_update',
      'git.commit_staged',
      'git.branch_change',
      'git.conflict_resolve',
      'git.operation'
    ]
  };
  for (const [permission, aliases] of Object.entries(operations)) {
    for (const operation of aliases) {
      expect(applicationPolicyCapability(`project.${operation}`)).toBe(`projects.${permission}`);
      expect(applicationDomain(`project.${operation}`)).toBe('projects');
    }
  }
  expect(applicationDomain('project.files.unknown')).toBeUndefined();
  expect(applicationDomain('project.git.cancel')).toBeUndefined();
  expect(applicationPolicyCapability('session.project.assign')).toBe('sessions.manage');
});

it.each(['projects', 'directory'])(
  'adds a forward %s permission description retaining the original source',
  (key) => {
    const current = nativeAppStoreDescriptions().find((entry) => entry.sourceKey === key)!;
    const original = nativeAppStoreDescriptionHistory().find(
      (entry) => entry.sourceKey === key && entry.revision === '2026.10.31.1'
    )!;
    expect(original.version.manifest.permissions).toEqual(
      key === 'directory' ? ['organization.people.search', 'organization.teams.search'] : []
    );
    const permissionRevision = nativeAppStoreDescriptionHistory().find(
      (entry) => entry.sourceKey === key && entry.revision === '2026.11.01.1'
    )!;
    expect(permissionRevision.predecessor).toBe(original.revision);
    const retainedCoverage = nativeAppStoreDescriptionHistory().find(
      (entry) => entry.sourceKey === key && entry.revision === '2026.11.01.2'
    )!;
    expect(retainedCoverage.predecessor).toBe(permissionRevision.revision);
    if (key === 'directory') {
      expect(current.predecessor).toBe(retainedCoverage.revision);
      expect(current.revision).toBe('2026.11.05.1');
      expect(current.version.manifest.hosts).toContain('mobile');
    } else {
      expect(current).toEqual(retainedCoverage);
    }
    expect(current.version.manifest.permissions).toContain(`${key}.read`);
    expect(current.version.manifest.hosts).toEqual(
      expect.arrayContaining(original.version.manifest.hosts)
    );
    expect(current.version.manifest.capabilities[0]!.operations).toEqual(
      expect.arrayContaining(original.version.manifest.capabilities[0]!.operations)
    );
    expect(current.version.artifactDigest).not.toBe(original.version.artifactDigest);
    expect(
      nativeAppStoreDescriptionHistory().find(
        (entry) => entry.sourceKey === key && entry.revision === current.revision
      )
    ).toEqual(current);
  }
);
