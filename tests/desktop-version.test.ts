import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isDesktopVersion } from '../apps/desktop/src/version.js';
import { selectManualRelease as select } from '../apps/desktop/src/manual-update.js';

const publisher = {
  origin: 'https://publisher.invalid',
  channel: 'beta' as const,
  mobilePlatforms: []
};
const selectManualRelease = (catalog: unknown, version: string, platform: string, arch: string) =>
  select(catalog, version, platform, arch, publisher);

it.each([
  '0.0.0',
  '0.0.8-beta',
  '12.123.456-beta.1',
  '999.999.999',
  '0.0.8-beta+build.12',
  '0.0.8+build-12'
])('accepts canonical SemVer %s without remapping', (version) =>
  expect(isDesktopVersion(version)).toBe(true)
);

it.each([
  '1000.0.0-beta',
  '0.1000.0-beta',
  '0.0.1000-beta',
  '00.0.8-beta',
  '0.0',
  '0.0.-1-beta',
  '0.0.8-beta\n',
  '../0.0.8-beta',
  'beta-0.0.8',
  'v0.0.8-beta',
  '0.0.8-beta.01',
  '0.0.8+'
])('rejects invalid release name %j', (value) => {
  expect(isDesktopVersion(value)).toBe(false);
});

it('defaults to a canonical desktop version with a matching workspace lock', () => {
  const pkg = JSON.parse(
    readFileSync(new URL('../apps/desktop/package.json', import.meta.url), 'utf8')
  );
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  expect(isDesktopVersion(pkg.version)).toBe(true);
  expect(lock.packages['apps/desktop'].version).toBe(pkg.version);
});

it('uses standard SemVer precedence without reordering historical versions', () => {
  const catalog = (version: string) => ({
    schemaVersion: 1,
    downloads: [
      {
        version,
        platform: 'darwin',
        arch: 'arm64',
        bytes: 1,
        sha256: 'a'.repeat(64),
        url: `${publisher.origin}/downloads/desktop/v${version}/${encodeURIComponent(`KeeCo-${version}-mac-arm64.dmg`)}`
      }
    ]
  });
  for (const [current, next] of [
    ['0.0.9-beta', '0.0.10-beta'],
    ['0.9.999-beta', '0.10.0-beta'],
    ['0.999.999-beta', '1.0.0-beta'],
    ['0.0.8-beta', '0.1.0-beta.7'],
    ['0.0.8-beta', '0.0.8-beta.1'],
    ['0.0.8-beta.1', '0.0.8'],
    ['0.0.8-beta', '0.0.9-beta+build.12']
  ]) {
    expect(selectManualRelease(catalog(next!), current!, 'darwin', 'arm64')?.version).toBe(next);
    expect(selectManualRelease(catalog(current!), next!, 'darwin', 'arm64')).toBeNull();
  }
  expect(selectManualRelease(catalog('0.0.8-beta'), '0.0.8-beta', 'darwin', 'arm64')).toBeNull();
  expect(
    selectManualRelease(catalog('0.0.8-beta+build.12'), '0.0.8-beta', 'darwin', 'arm64')
  ).toBeNull();
  expect(selectManualRelease(catalog('0.0.9-beta'), '0.0.8', 'darwin', 'arm64')).toBeNull();
});
