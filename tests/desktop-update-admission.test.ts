import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// Plain-JS release tooling, typed locally below (same pattern as
// tests/desktop-release-manifest.test.ts).
// @ts-expect-error untyped plain-JS release tool by design
import * as manifestUntyped from '../scripts/release/manifest.mjs';
// @ts-expect-error untyped plain-JS release tool by design
import * as admissionUntyped from '../scripts/release/update-admission.mjs';

/**
 * Desktop update admission (A05, EC-08 / G6 slice 3).
 *
 * Admission is a decision, never an install. A missing channel, a bad
 * signature and staged bytes that drifted from the signed manifest are all
 * refusals, and every refusal must leave the current installation
 * byte-identical. Real update hosts and certificates stay external and blocked.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

interface ReleaseModule {
  buildPackageManifest(
    root: string,
    metadata: { platform: string; arch: string; version: string }
  ): Promise<{ packageDigest: string; files: readonly unknown[] }>;
  serializeManifest(manifest: unknown): string;
  signManifestBytes(manifestBytes: string, privateKeyPem: string): string;
}

type AdmissionVerdict =
  | { ok: true; packageDigest: string; files: number }
  | { ok: false; reason: string; detail: string };

interface AdmissionModule {
  admitUpdate(input: {
    staging: string;
    manifestPath: string | null;
    signaturePath: string | null;
    publicKeyPath: string | null;
  }): Promise<AdmissionVerdict>;
}

const release = manifestUntyped as unknown as ReleaseModule;
const admission = admissionUntyped as unknown as AdmissionModule;

const roots: string[] = [];

afterAll(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined))
  );
});

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'keeco-update-'));
  roots.push(root);
  return root;
}

async function writeTree(root: string, contents: Record<string, string>): Promise<void> {
  for (const [relative, text] of Object.entries(contents)) {
    const absolute = join(root, ...relative.split('/'));
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, text);
  }
}

/** Independent content fingerprint of the current installation. */
async function hashTree(root: string): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  const walk = async (relative: string): Promise<void> => {
    const directory = relative === '' ? root : join(root, ...relative.split('/'));
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      const bytes = await readFile(join(root, ...path.split('/')));
      hashes[path] = createHash('sha256').update(bytes).digest('hex');
    }
  };
  await walk('');
  return hashes;
}

interface Fixture {
  readonly staging: string;
  readonly install: string;
  readonly manifestPath: string;
  readonly signaturePath: string;
  readonly publicKeyPath: string;
  readonly packageDigest: string;
}

async function fixture(): Promise<Fixture> {
  const root = await makeRoot();
  const staging = join(root, 'staging');
  const install = join(root, 'install');
  const metadata = join(root, 'release');
  await writeTree(staging, {
    'resources/app.txt': 'version-2',
    'resources/node/bin/node': 'runtime'
  });
  await writeTree(install, {
    'app.txt': 'version-1',
    'node/bin/node': 'runtime',
    'data/keeco.sqlite': 'user data'
  });
  await mkdir(metadata, { recursive: true });

  const { privateKey, publicKey } = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const manifest = await release.buildPackageManifest(staging, {
    platform: 'darwin',
    arch: 'arm64',
    version: '0.2.0-test'
  });
  const manifestBytes = release.serializeManifest(manifest);
  const manifestPath = join(metadata, 'release-manifest.json');
  const signaturePath = join(metadata, 'release-manifest.sig');
  const publicKeyPath = join(metadata, 'release.pub');
  await writeFile(manifestPath, manifestBytes);
  await writeFile(signaturePath, release.signManifestBytes(manifestBytes, privateKey));
  await writeFile(publicKeyPath, publicKey);
  return {
    staging,
    install,
    manifestPath,
    signaturePath,
    publicKeyPath,
    packageDigest: manifest.packageDigest
  };
}

describe('desktop update admission', () => {
  it('refuses without a channel and leaves the installation untouched', async () => {
    const target = await fixture();
    const before = await hashTree(target.install);

    const noSignature = await admission.admitUpdate({
      staging: target.staging,
      manifestPath: target.manifestPath,
      signaturePath: null,
      publicKeyPath: target.publicKeyPath
    });
    expect(noSignature).toMatchObject({ ok: false, reason: 'update_channel_not_configured' });

    const noKey = await admission.admitUpdate({
      staging: target.staging,
      manifestPath: target.manifestPath,
      signaturePath: target.signaturePath,
      publicKeyPath: join(dirname(target.publicKeyPath), 'absent.pub')
    });
    expect(noKey).toMatchObject({ ok: false, reason: 'update_channel_not_configured' });

    expect(await hashTree(target.install)).toEqual(before);
  });

  it('refuses a signature that does not cover the manifest and leaves the installation untouched', async () => {
    const target = await fixture();
    const before = await hashTree(target.install);
    // Well-formed base64 that is not a signature by the pinned key.
    await writeFile(target.signaturePath, Buffer.alloc(64, 7).toString('base64'));

    const verdict = await admission.admitUpdate({
      staging: target.staging,
      manifestPath: target.manifestPath,
      signaturePath: target.signaturePath,
      publicKeyPath: target.publicKeyPath
    });
    expect(verdict).toMatchObject({ ok: false, reason: 'update_signature_invalid' });
    expect(await hashTree(target.install)).toEqual(before);
  });

  it('refuses staging bytes that drifted from the signed manifest', async () => {
    const target = await fixture();
    const before = await hashTree(target.install);
    await writeFile(join(target.staging, 'resources', 'app.txt'), 'tampered');

    const verdict = await admission.admitUpdate({
      staging: target.staging,
      manifestPath: target.manifestPath,
      signaturePath: target.signaturePath,
      publicKeyPath: target.publicKeyPath
    });
    expect(verdict).toMatchObject({ ok: false, reason: 'update_content_mismatch' });
    expect(await hashTree(target.install)).toEqual(before);
  });

  it('admits a correctly signed update without touching the installation', async () => {
    const target = await fixture();
    const before = await hashTree(target.install);

    const verdict = await admission.admitUpdate({
      staging: target.staging,
      manifestPath: target.manifestPath,
      signaturePath: target.signaturePath,
      publicKeyPath: target.publicKeyPath
    });
    expect(verdict).toMatchObject({ ok: true, packageDigest: target.packageDigest, files: 2 });
    // Admission never installs: applying an admitted update is the caller's
    // explicit step, so the running product is untouched here too.
    expect(await hashTree(target.install)).toEqual(before);
  });
});
