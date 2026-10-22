import { createHash, generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// The release tooling is deliberately plain JavaScript (zero build step, usable
// by an operator on a clean checkout). The expected TS7016 is absorbed here,
// once, and the module is immediately given a precise local contract.
// @ts-expect-error untyped plain-JS release tool by design
import * as releaseUntyped from '../scripts/release/manifest.mjs';
// @ts-expect-error untyped plain-JS release tool by design
import * as stageUntyped from '../scripts/release/stage.mjs';

/**
 * Desktop release manifest + detached signature + staging assembler (A05,
 * EC-08 / G6). `electron-builder.yml` consumes `staging/node` and
 * `staging/backend`; the assembler is the reproducible-input half and stages
 * ONLY a digest-pinned plan. The plan itself (a downloaded Node runtime and a
 * real `npm ci` production closure) is the external H02 step — every fixture
 * here is synthetic, and these assertions are never evidence that a real
 * desktop release was produced.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

interface ManifestFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

interface PackageManifest {
  readonly version: 1;
  readonly platform: string;
  readonly arch: string;
  readonly packageVersion: string;
  readonly files: readonly ManifestFile[];
  readonly packageDigest: string;
}

interface ReleaseModule {
  buildPackageManifest(
    root: string,
    metadata: { platform: string; arch: string; version: string }
  ): Promise<PackageManifest>;
  digestOf(files: readonly ManifestFile[]): string;
  serializeManifest(manifest: PackageManifest): string;
  parseManifest(text: string): PackageManifest;
  signManifestBytes(manifestBytes: string, privateKeyPem: string): string;
  verifyManifestSignature(
    manifestBytes: string,
    signatureBase64: string,
    publicKeyPem: string
  ): { ok: boolean; reason?: string; detail?: string };
  verifyManifestAgainstRoot(
    manifest: PackageManifest,
    root: string
  ): Promise<{ ok: boolean; reason?: string; detail?: string }>;
}

const release = releaseUntyped as unknown as ReleaseModule;

interface StagedFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

interface StagePlan {
  platform: string;
  arch: string;
  runtime: { root: string; files: StagedFile[] };
  backend: { root: string; files: StagedFile[] };
}

interface StageModule {
  stageRelease(input: { plan: StagePlan; output: string }): Promise<{
    ok: boolean;
    platform: string;
    arch: string;
    runtimeFiles: number;
    backendFiles: number;
    bytes: number;
  }>;
  nativeArchitecture(bytes: Buffer): { format: string; arch: string | null };
}

const stage = stageUntyped as unknown as StageModule;

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const METADATA = { platform: 'darwin', arch: 'arm64', version: '0.1.0-test' } as const;

const roots: string[] = [];

afterAll(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined))
  );
});

async function makeRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

async function makeTree(
  contents: Record<string, string>
): Promise<{ root: string; write: (path: string, text: string) => Promise<void> }> {
  const root = await makeRoot('keeco-release-');
  const write = async (relative: string, text: string): Promise<void> => {
    const absolute = join(root, ...relative.split('/'));
    await mkdir(dirname(absolute), { recursive: true });
    await writeFile(absolute, text);
  };
  for (const [relative, text] of Object.entries(contents)) {
    await write(relative, text);
  }
  return { root, write };
}

function keypair(): { privatePem: string; publicPem: string } {
  const pair = generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  return { privatePem: pair.privateKey, publicPem: pair.publicKey };
}

describe('release manifest', () => {
  it('records sorted POSIX paths with real digests and sizes', async () => {
    const tree = await makeTree({
      'resources/node/bin/node': 'binary',
      'resources/backend/apps/api/dist/local-entry.js': 'console.log(1);\n',
      'resources/config.desktop.yaml': 'host: 127.0.0.1\n'
    });
    const manifest = await release.buildPackageManifest(tree.root, METADATA);

    expect(manifest.version).toBe(1);
    expect(manifest.files.map((file) => file.path)).toEqual([
      'resources/backend/apps/api/dist/local-entry.js',
      'resources/config.desktop.yaml',
      'resources/node/bin/node'
    ]);
    for (const file of manifest.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/u);
      const bytes = await readFile(join(tree.root, ...file.path.split('/')));
      expect(file.bytes).toBe(bytes.byteLength);
    }
    expect(manifest.packageDigest).toBe(release.digestOf(manifest.files));
  });

  it('produces the same digest for the same contents on every build', async () => {
    const contents = { 'a.txt': 'one', 'nested/b.txt': 'two' };
    const first = await makeTree(contents);
    const second = await makeTree(contents);
    const left = await release.buildPackageManifest(first.root, METADATA);
    const right = await release.buildPackageManifest(second.root, METADATA);
    expect(right.packageDigest).toBe(left.packageDigest);
    expect(release.serializeManifest(right)).toBe(release.serializeManifest(left));

    // Metadata travels with the manifest but not with the digest: the same
    // bytes for another platform keep the content identity.
    const other = await release.buildPackageManifest(second.root, {
      ...METADATA,
      platform: 'linux',
      arch: 'x64'
    });
    expect(other.packageDigest).toBe(left.packageDigest);
    expect(other.platform).toBe('linux');
  });

  it('refuses symlinks and private-key material', async () => {
    const tree = await makeTree({ 'real.txt': 'x' });
    await symlink(join(tree.root, 'real.txt'), join(tree.root, 'link.txt'));
    await expect(release.buildPackageManifest(tree.root, METADATA)).rejects.toMatchObject({
      code: 'release_symlink_refused'
    });
    await unlink(join(tree.root, 'link.txt'));

    await tree.write('signing.pem', '-----BEGIN PRIVATE KEY-----');
    await expect(release.buildPackageManifest(tree.root, METADATA)).rejects.toMatchObject({
      code: 'release_private_material_refused'
    });
  });

  it('parses only self-consistent manifests', async () => {
    const tree = await makeTree({ 'a.txt': 'one' });
    const manifest = await release.buildPackageManifest(tree.root, METADATA);
    expect(release.parseManifest(release.serializeManifest(manifest))).toEqual(manifest);

    const tampered = release.serializeManifest({
      ...manifest,
      files: manifest.files.map((file) => ({ ...file, bytes: file.bytes + 1 }))
    });
    let digestError: unknown;
    try {
      release.parseManifest(tampered);
    } catch (caught) {
      digestError = caught;
    }
    expect(digestError).toMatchObject({ code: 'release_manifest_digest_mismatch' });

    const unsorted = release.serializeManifest({
      ...manifest,
      files: [...manifest.files, { path: '0-first.txt', sha256: '0'.repeat(64), bytes: 0 }],
      packageDigest: release.digestOf([
        ...manifest.files,
        { path: '0-first.txt', sha256: '0'.repeat(64), bytes: 0 }
      ])
    });
    let orderError: unknown;
    try {
      release.parseManifest(unsorted);
    } catch (caught) {
      orderError = caught;
    }
    expect(orderError).toMatchObject({ code: 'release_manifest_invalid' });
  });
});

describe('release manifest signature', () => {
  const { privatePem, publicPem } = keypair();
  const other = keypair();

  async function signedTree(): Promise<{ manifestBytes: string; signature: string }> {
    const tree = await makeTree({ 'resources/app.txt': 'payload' });
    const manifest = await release.buildPackageManifest(tree.root, METADATA);
    const manifestBytes = release.serializeManifest(manifest);
    return { manifestBytes, signature: release.signManifestBytes(manifestBytes, privatePem) };
  }

  it('accepts a signature from the pinned key', async () => {
    const { manifestBytes, signature } = await signedTree();
    expect(release.verifyManifestSignature(manifestBytes, signature, publicPem)).toEqual({
      ok: true
    });
  });

  it('refuses one tampered byte, a different key and a malformed key', async () => {
    const { manifestBytes, signature } = await signedTree();
    expect(
      release.verifyManifestSignature(`${manifestBytes} `, signature, publicPem)
    ).toMatchObject({ ok: false, reason: 'release_signature_invalid' });
    expect(
      release.verifyManifestSignature(manifestBytes, signature, other.publicPem)
    ).toMatchObject({ ok: false, reason: 'release_signature_invalid' });
    expect(release.verifyManifestSignature(manifestBytes, signature, 'not a key')).toMatchObject({
      ok: false,
      reason: 'release_public_key_invalid'
    });
    expect(release.verifyManifestSignature(manifestBytes, '', publicPem)).toMatchObject({
      ok: false,
      reason: 'release_signature_missing'
    });
    expect(release.verifyManifestSignature(manifestBytes, signature, '')).toMatchObject({
      ok: false,
      reason: 'release_public_key_missing'
    });
  });

  it('detects staging bytes that drifted from a validly signed manifest', async () => {
    const tree = await makeTree({ 'resources/app.txt': 'payload', 'resources/other.txt': 'x' });
    const manifest = await release.buildPackageManifest(tree.root, METADATA);
    expect(await release.verifyManifestAgainstRoot(manifest, tree.root)).toEqual({ ok: true });

    await tree.write('resources/app.txt', 'payload-changed');
    expect(await release.verifyManifestAgainstRoot(manifest, tree.root)).toMatchObject({
      ok: false,
      reason: 'release_content_mismatch'
    });
  });
});

describe('release manifest CLI', () => {
  it('verifies a signed tree and refuses the same tree after one byte moves', async () => {
    const tree = await makeTree({ 'resources/app.txt': 'payload' });
    const metadata = await makeRoot('keeco-release-meta-');
    const { privatePem, publicPem } = keypair();
    const manifest = await release.buildPackageManifest(tree.root, METADATA);
    const manifestBytes = release.serializeManifest(manifest);
    const manifestPath = join(metadata, 'manifest.json');
    const signaturePath = join(metadata, 'manifest.sig');
    const publicKeyPath = join(metadata, 'release.pub');
    await writeFile(manifestPath, manifestBytes);
    await writeFile(signaturePath, release.signManifestBytes(manifestBytes, privatePem));
    await writeFile(publicKeyPath, publicPem);

    const verify = (): { status: number | null; stdout: string } => {
      const result = spawnSync(
        process.execPath,
        [
          resolve(REPO_ROOT, 'scripts/release/verify-manifest.mjs'),
          '--manifest',
          manifestPath,
          '--signature',
          signaturePath,
          '--public-key',
          publicKeyPath,
          '--root',
          tree.root
        ],
        { encoding: 'utf8', cwd: REPO_ROOT }
      );
      return { status: result.status, stdout: result.stdout };
    };

    const accepted = verify();
    expect(accepted.status).toBe(0);
    expect(JSON.parse(accepted.stdout)).toMatchObject({
      ok: true,
      packageDigest: manifest.packageDigest
    });

    await tree.write('resources/app.txt', 'payload-changed');
    const refused = verify();
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({
      ok: false,
      reason: 'release_content_mismatch'
    });
  });
});

/** Minimal Mach-O 64 header: magic + cputype are all the architecture sniff needs. */
function machO(arch: 'arm64' | 'x64'): Buffer {
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(arch === 'arm64' ? 0x0100000c : 0x01000007, 4);
  return bytes;
}

/** Minimal ELF64 little-endian header with the matching e_machine. */
function elf(arch: 'arm64' | 'x64'): Buffer {
  const bytes = Buffer.alloc(64);
  bytes[0] = 0x7f;
  bytes[1] = 0x45;
  bytes[2] = 0x4c;
  bytes[3] = 0x46;
  bytes[4] = 2;
  bytes[5] = 1;
  bytes.writeUInt16LE(arch === 'arm64' ? 0xb7 : 0x3e, 18);
  return bytes;
}

async function makeSourceTree(
  prefix: string,
  entries: ReadonlyArray<readonly [string, Buffer | string]>
): Promise<{ root: string; files: StagedFile[] }> {
  const root = await makeRoot(prefix);
  const files: StagedFile[] = [];
  for (const [path, contents] of entries) {
    const absolute = join(root, ...path.split('/'));
    await mkdir(dirname(absolute), { recursive: true });
    const buffer = typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents;
    await writeFile(absolute, buffer);
    files.push({
      path,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      bytes: buffer.byteLength
    });
  }
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return { root, files };
}

async function plannedFixture(): Promise<StagePlan> {
  const runtime = await makeSourceTree('keeco-stage-node-', [
    ['bin/node', '#!/bin/sh\necho node\n'],
    ['LICENSE', 'Node.js license text\n']
  ]);
  const backend = await makeSourceTree('keeco-stage-backend-', [
    ['dist/api.js', 'export const api = 1;\n'],
    ['migrations/0001_init.sql', 'create schema keeco;\n'],
    ['native/keeco.node', machO('arm64')]
  ]);
  return { platform: 'darwin', arch: 'arm64', runtime, backend };
}

describe('release staging assembler', () => {
  it('stages exactly the pinned plan into the layout electron-builder reads', async () => {
    const plan = await plannedFixture();
    const output = join(await makeRoot('keeco-stage-out-'), 'staging');

    const summary = await stage.stageRelease({ plan, output });
    expect(summary).toMatchObject({
      ok: true,
      platform: 'darwin',
      arch: 'arm64',
      runtimeFiles: 2,
      backendFiles: 3
    });
    expect(summary.bytes).toBeGreaterThan(0);

    expect(await readFile(join(output, 'node', 'bin', 'node'), 'utf8')).toBe(
      '#!/bin/sh\necho node\n'
    );
    expect(await readFile(join(output, 'backend', 'dist', 'api.js'), 'utf8')).toBe(
      'export const api = 1;\n'
    );
    expect((await readFile(join(output, 'backend', 'native', 'keeco.node'))).byteLength).toBe(32);
  });

  it('refuses unplanned content in either direction', async () => {
    const smuggled = await plannedFixture();
    const smuggledFile = join(smuggled.backend.root, 'dist', 'smuggled.js');
    await mkdir(dirname(smuggledFile), { recursive: true });
    await writeFile(smuggledFile, 'export const x = 1;\n');
    await expect(
      stage.stageRelease({ plan: smuggled, output: join(await makeRoot('keeco-stage-out-'), 's') })
    ).rejects.toMatchObject({ code: 'release_stage_closure_mismatch' });

    const tampered = await plannedFixture();
    await writeFile(join(tampered.runtime.root, 'LICENSE'), 'tampered\n');
    await expect(
      stage.stageRelease({ plan: tampered, output: join(await makeRoot('keeco-stage-out-'), 's') })
    ).rejects.toMatchObject({ code: 'release_stage_content_mismatch' });
  });

  it('refuses symlinks and key material instead of copying them', async () => {
    const linked = await plannedFixture();
    await symlink(
      join(linked.backend.root, 'dist', 'api.js'),
      join(linked.backend.root, 'dist', 'link.js')
    );
    await expect(
      stage.stageRelease({ plan: linked, output: join(await makeRoot('keeco-stage-out-'), 's') })
    ).rejects.toMatchObject({ code: 'release_stage_symlink_refused' });

    const secret = await plannedFixture();
    secret.backend.files.push({ path: 'dist/.env', sha256: '0'.repeat(64), bytes: 0 });
    secret.backend.files.sort((left, right) => (left.path < right.path ? -1 : 1));
    await expect(
      stage.stageRelease({ plan: secret, output: join(await makeRoot('keeco-stage-out-'), 's') })
    ).rejects.toMatchObject({ code: 'release_private_material_refused' });
  });

  it('refuses a native module built for the wrong CPU or platform', async () => {
    const runtime = await makeSourceTree('keeco-stage-node-', [['bin/node', 'node\n']]);
    const x64 = await makeSourceTree('keeco-stage-x64-', [
      ['dist/api.js', 'export const api = 1;\n'],
      ['native/keeco.node', machO('x64')]
    ]);
    await expect(
      stage.stageRelease({
        plan: { platform: 'darwin', arch: 'arm64', runtime, backend: x64 },
        output: join(await makeRoot('keeco-stage-out-'), 's')
      })
    ).rejects.toMatchObject({ code: 'release_stage_native_arch_mismatch' });

    const linuxBinary = await makeSourceTree('keeco-stage-elf-', [
      ['dist/api.js', 'export const api = 1;\n'],
      ['native/keeco.node', elf('arm64')]
    ]);
    await expect(
      stage.stageRelease({
        plan: { platform: 'darwin', arch: 'arm64', runtime, backend: linuxBinary },
        output: join(await makeRoot('keeco-stage-out-'), 's')
      })
    ).rejects.toMatchObject({ code: 'release_stage_native_format_mismatch' });

    // The header, not the file name, is what was checked.
    expect(stage.nativeArchitecture(machO('arm64'))).toEqual({ format: 'mach-o', arch: 'arm64' });
    expect(stage.nativeArchitecture(elf('x64'))).toEqual({ format: 'elf', arch: 'x64' });
    expect(stage.nativeArchitecture(Buffer.from('not a binary'))).toEqual({
      format: 'unknown',
      arch: null
    });
  });

  it('validates universal Mach-O slices for both targets and refuses forged slice tables', async () => {
    const universal = Buffer.alloc(112);
    universal.writeUInt32BE(0xcafebabe, 0);
    universal.writeUInt32BE(2, 4);
    for (const [index, arch] of (['arm64', 'x64'] as const).entries()) {
      const slice = machO(arch);
      const entry = 8 + index * 20;
      universal.writeUInt32BE(slice.readUInt32LE(4), entry);
      universal.writeUInt32BE(48 + index * 32, entry + 8);
      universal.writeUInt32BE(32, entry + 12);
      slice.copy(universal, 48 + index * 32);
    }
    const runtime = await makeSourceTree('keeco-universal-node-', [['bin/node', 'node\n']]);
    const backend = await makeSourceTree('keeco-universal-backend-', [
      ['native/events.node', universal]
    ]);
    for (const arch of ['arm64', 'x64']) {
      await stage.stageRelease({
        plan: { platform: 'darwin', arch, runtime, backend },
        output: join(await makeRoot('keeco-universal-out-'), 's')
      });
    }
    for (const [offset, value] of [
      [4, 100],
      [16, 0],
      [20, 9999],
      [36, 48],
      [28, 0x0100000c]
    ]) {
      const forged = Buffer.from(universal);
      forged.writeUInt32BE(value!, offset!);
      expect(stage.nativeArchitecture(forged).arch).toBeNull();
    }
    expect(stage.nativeArchitecture(universal.subarray(0, 60)).arch).toBeNull();
    await expect(
      stage.stageRelease({
        plan: { platform: 'win32', arch: 'x64', runtime, backend },
        output: join(await makeRoot('keeco-universal-out-'), 's')
      })
    ).rejects.toMatchObject({ code: 'release_stage_native_format_mismatch' });
  });

  it('refuses a non-empty output directory and leaves it untouched', async () => {
    const plan = await plannedFixture();
    const output = await makeRoot('keeco-stage-out-');
    await writeFile(join(output, 'existing.bin'), 'keep\n');

    await expect(stage.stageRelease({ plan, output })).rejects.toMatchObject({
      code: 'release_stage_output_not_empty'
    });
    expect(await readFile(join(output, 'existing.bin'), 'utf8')).toBe('keep\n');
  });
});
