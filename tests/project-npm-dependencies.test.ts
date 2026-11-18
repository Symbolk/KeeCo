import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createNpmDependencySnapshot,
  npmDependencyLimits,
  npmIntegrity
} from '../packages/execution-plane/src/project-npm-dependencies.js';

const bytes = Buffer.from('package archive');
const archive = {
  bytes,
  integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`
};
const packageJson = Buffer.from(
  JSON.stringify({ name: 'test', dependencies: { example: '1.0.0' } })
);
const lock = (entry: Record<string, unknown> = {}) =>
  Buffer.from(
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { dependencies: { example: '1.0.0' } },
        'node_modules/example': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/example/-/example-1.0.0.tgz',
          integrity: archive.integrity,
          ...entry
        }
      }
    })
  );
const create = (extra: Partial<Parameters<typeof createNpmDependencySnapshot>[0]> = {}) =>
  createNpmDependencySnapshot({ packageJson, lockfile: lock(), archives: [archive], ...extra });

describe('locked npm dependency snapshot', () => {
  it('binds exact manifest, lockfile and project-relative install root', () => {
    const original = create();
    expect(original.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(create().digest).toBe(original.digest);
    expect(create({ root: 'packages/app' }).digest).not.toBe(original.digest);
    expect(
      create({ packageJson: Buffer.concat([packageJson, Buffer.from('\n')]) }).digest
    ).not.toBe(original.digest);
    expect(create({ lockfile: Buffer.concat([lock(), Buffer.from('\n')]) }).digest).not.toBe(
      original.digest
    );
  });
  it('requires complete matching archives and rejects corruption, extras and duplicates', () => {
    expect(() =>
      create({ archives: Array.from({ length: npmDependencyLimits.archives + 1 }, () => archive) })
    ).toThrow('npm_dependency_limit_exceeded');
    expect(() => create({ archives: [] })).toThrow('npm_dependency_archive_missing');
    expect(() => create({ archives: [{ ...archive, bytes: Buffer.from('corrupt') }] })).toThrow(
      'npm_dependency_integrity_mismatch'
    );
    expect(() => create({ archives: [archive, archive] })).toThrow(
      'npm_dependency_archive_unexpected'
    );
    expect(() =>
      create({
        archives: [
          { ...archive, integrity: `sha256-${createHash('sha256').update(bytes).digest('base64')}` }
        ]
      })
    ).toThrow('npm_dependency_archive_unexpected');
  });
  it('keeps npm workspace links in the source without treating them as remote packages', () => {
    const contents = JSON.parse(lock().toString());
    contents.packages['packages/lib'] = { name: '@test/lib', version: '1.0.0' };
    contents.packages['node_modules/@test/lib'] = { resolved: 'packages/lib', link: true };
    expect(create({ lockfile: Buffer.from(JSON.stringify(contents)) }).archives).toHaveLength(1);
  });
  it('keeps vendored packages inside the source and rejects out-of-tree file references', () => {
    expect(
      create({ lockfile: lock({ resolved: 'file:vendor/example' }), archives: [] }).archives
    ).toEqual([]);
    for (const path of ['../private', '/absolute', 'vendor/%2e%2e/file']) {
      expect(() => create({ lockfile: lock({ resolved: 'file:' + path }), archives: [] })).toThrow(
        'transport_unsupported'
      );
    }
  });
  it('omits only optional archives for a different native target', () => {
    const inputs = {
      packageJson,
      lockfile: lock({ optional: true, os: ['!' + process.platform] }),
      archives: []
    };
    expect(createNpmDependencySnapshot(inputs, true).nativeTarget).toBe(
      process.platform + '-' + process.arch
    );
    expect(() => createNpmDependencySnapshot(inputs)).toThrow('archive_missing');
  });
  it('rejects unsupported or unverifiable lock transports', () => {
    expect(() => create({ lockfile: Buffer.from('{"lockfileVersion":1}') })).toThrow(
      'npm_dependency_lock_version_unsupported'
    );
    expect(() =>
      create({ lockfile: lock({ resolved: 'git+https://example.org/package.git' }) })
    ).toThrow('npm_dependency_transport_unsupported');
    expect(() => create({ lockfile: lock({ integrity: undefined }) })).toThrow(
      'npm_dependency_integrity_required'
    );
    expect(() => npmIntegrity('sha512-AQ==')).toThrow('npm_dependency_integrity_invalid');
    expect(() => npmIntegrity(`${archive.integrity} sha1-AAAA`)).toThrow(
      'npm_dependency_integrity_invalid'
    );
    expect(() => create({ packageJson: Buffer.from('[]') })).toThrow(
      'npm_dependency_manifest_invalid'
    );
  });
  it.each(['../outside', '/absolute', 'app//child', 'app\\child', 'a\0b', 'a/./b'])(
    'rejects invalid root %j',
    (root) => {
      expect(() => create({ root })).toThrow('npm_dependency_root_invalid');
    }
  );
});
