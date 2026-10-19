/**
 * Desktop package manifest and detached signature verification (A05, EC-08).
 *
 * A packaged build is only admissible when the bytes that describe it are
 * reproducible and signed by the release key. This module owns the
 * Node-runnable half of that chain; the Apple/Windows certificates,
 * notarization and the real update host stay external and are reported as
 * `blocked` by `apps/desktop/scripts/verify-package.mjs` rather than simulated
 * here.
 *
 * Invariants:
 * - Paths are POSIX, relative, sorted by code unit and never contain `..`.
 * - Symlinks and private-key material are refused: a release tree is flat
 *   content, not a routing table, and never a secret store.
 * - `packageDigest` is SHA-256 over the canonical JSON of the file list, so the
 *   same tree produces the same digest on any platform.
 * - Verification fails closed: a missing key, a malformed key, a wrong key and
 *   a single tampered byte are refusals, never a partial success.
 */

import { Buffer } from 'node:buffer';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const FORBIDDEN_NAME = /^\.env|\.(pem|key|p12|pfx)$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

export class ReleaseManifestError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.name = 'ReleaseManifestError';
    this.code = code;
  }
}

const comparePaths = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Builds the manifest for one staging tree. `platform`, `arch` and `version`
 * are caller-supplied because the tree itself has no idea which product it
 * belongs to.
 */
export async function buildPackageManifest(root, { platform, arch, version } = {}) {
  if (typeof root !== 'string' || root.length === 0) {
    throw new ReleaseManifestError('release_root_invalid', 'a staging root is required');
  }
  for (const [field, value] of [
    ['platform', platform],
    ['arch', arch],
    ['version', version]
  ]) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new ReleaseManifestError('release_metadata_invalid', `${field} is required`);
    }
  }
  const files = await collect(root, '');
  files.sort((left, right) => comparePaths(left.path, right.path));
  return {
    version: 1,
    platform,
    arch,
    packageVersion: version,
    files,
    packageDigest: digestOf(files)
  };
}

async function collect(root, relative) {
  const directory = relative === '' ? root : join(root, ...relative.split('/'));
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) => comparePaths(left.name, right.name));
  const files = [];
  for (const entry of entries) {
    const path = relative === '' ? entry.name : `${relative}/${entry.name}`;
    const absolute = join(root, ...path.split('/'));
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) {
      throw new ReleaseManifestError('release_symlink_refused', path);
    }
    if (FORBIDDEN_NAME.test(entry.name)) {
      throw new ReleaseManifestError('release_private_material_refused', path);
    }
    if (info.isDirectory()) {
      files.push(...(await collect(root, path)));
      continue;
    }
    if (!info.isFile()) {
      throw new ReleaseManifestError('release_entry_unsupported', path);
    }
    const bytes = await readFile(absolute);
    files.push({
      path,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength
    });
  }
  return files;
}

/** Canonical form the digest is taken over: no whitespace, fixed field order. */
export function canonicalFiles(files) {
  return JSON.stringify(files.map((file) => [file.path, file.sha256, file.bytes]));
}

export function digestOf(files) {
  return createHash('sha256').update(canonicalFiles(files)).digest('hex');
}

/** Fixed serialization: the signed bytes must not depend on insertion accidents. */
export function serializeManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/** Parses and re-derives the digest; a manifest that lies about itself is refused. */
export function parseManifest(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ReleaseManifestError('release_manifest_invalid', 'manifest is not JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ReleaseManifestError('release_manifest_invalid', 'manifest is not an object');
  }
  if (parsed.version !== 1) {
    throw new ReleaseManifestError(
      'release_manifest_invalid',
      `unsupported version ${String(parsed.version)}`
    );
  }
  for (const field of ['platform', 'arch', 'packageVersion', 'packageDigest']) {
    if (typeof parsed[field] !== 'string' || parsed[field].length === 0) {
      throw new ReleaseManifestError('release_manifest_invalid', `${field} is missing`);
    }
  }
  if (!SHA256.test(parsed.packageDigest)) {
    throw new ReleaseManifestError(
      'release_manifest_invalid',
      'packageDigest is not a SHA-256 hex digest'
    );
  }
  if (!Array.isArray(parsed.files)) {
    throw new ReleaseManifestError('release_manifest_invalid', 'files is not an array');
  }
  const files = [];
  const seen = new Set();
  let previous = null;
  for (const entry of parsed.files) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new ReleaseManifestError('release_manifest_invalid', 'a file entry is not an object');
    }
    const { path, sha256, bytes } = entry;
    if (
      typeof path !== 'string' ||
      path.length === 0 ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
    ) {
      throw new ReleaseManifestError(
        'release_manifest_invalid',
        `path is not a flat relative POSIX path: ${String(path)}`
      );
    }
    if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
      throw new ReleaseManifestError('release_manifest_invalid', `${path} has no valid sha256`);
    }
    if (!Number.isSafeInteger(bytes) || bytes < 0) {
      throw new ReleaseManifestError('release_manifest_invalid', `${path} has no valid byte count`);
    }
    if (seen.has(path)) {
      throw new ReleaseManifestError('release_manifest_invalid', `${path} appears twice`);
    }
    seen.add(path);
    if (previous !== null && comparePaths(previous, path) >= 0) {
      throw new ReleaseManifestError('release_manifest_invalid', 'files are not sorted by path');
    }
    previous = path;
    files.push({ path, sha256, bytes });
  }
  const expected = digestOf(files);
  if (expected !== parsed.packageDigest) {
    throw new ReleaseManifestError(
      'release_manifest_digest_mismatch',
      `files hash to ${expected.slice(0, 12)}…, manifest says ${parsed.packageDigest.slice(0, 12)}…`
    );
  }
  return {
    version: 1,
    platform: parsed.platform,
    arch: parsed.arch,
    packageVersion: parsed.packageVersion,
    files,
    packageDigest: parsed.packageDigest
  };
}

export async function readManifest(path) {
  const text = await readFile(path, 'utf8').catch(() => null);
  if (text === null) {
    throw new ReleaseManifestError('release_manifest_missing', path);
  }
  return parseManifest(text);
}

/** Signs the exact manifest bytes; the detached signature is base64. */
export function signManifestBytes(manifestBytes, privateKeyPem) {
  let key;
  try {
    key = createPrivateKey(privateKeyPem);
  } catch {
    throw new ReleaseManifestError('release_private_key_invalid', 'not a readable private key');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new ReleaseManifestError(
      'release_private_key_invalid',
      `only Ed25519 is accepted, got ${String(key.asymmetricKeyType)}`
    );
  }
  return sign(null, Buffer.from(manifestBytes, 'utf8'), key).toString('base64');
}

/**
 * Verifies one detached signature. Returns a typed verdict instead of throwing
 * so callers can distinguish "no channel" from "bad signature" from "bad key".
 */
export function verifyManifestSignature(manifestBytes, signatureBase64, publicKeyPem) {
  if (typeof signatureBase64 !== 'string' || signatureBase64.trim().length === 0) {
    return {
      ok: false,
      reason: 'release_signature_missing',
      detail: 'no detached signature supplied'
    };
  }
  if (typeof publicKeyPem !== 'string' || publicKeyPem.trim().length === 0) {
    return {
      ok: false,
      reason: 'release_public_key_missing',
      detail: 'no pinned public key supplied'
    };
  }
  let key;
  try {
    key = createPublicKey(publicKeyPem);
  } catch {
    return {
      ok: false,
      reason: 'release_public_key_invalid',
      detail: 'public key is not readable PEM'
    };
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    return {
      ok: false,
      reason: 'release_public_key_invalid',
      detail: `only Ed25519 is accepted, got ${String(key.asymmetricKeyType)}`
    };
  }
  let accepted;
  try {
    accepted = verify(
      null,
      Buffer.from(manifestBytes, 'utf8'),
      key,
      Buffer.from(signatureBase64.trim(), 'base64')
    );
  } catch {
    accepted = false;
  }
  if (!accepted) {
    return {
      ok: false,
      reason: 'release_signature_invalid',
      detail: 'signature does not match the manifest bytes under the pinned key'
    };
  }
  return { ok: true };
}

/** Rebuilds the manifest from `root` and requires byte-identical contents. */
export async function verifyManifestAgainstRoot(manifest, root) {
  let rebuilt;
  try {
    rebuilt = await buildPackageManifest(root, {
      platform: manifest.platform,
      arch: manifest.arch,
      version: manifest.packageVersion
    });
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof ReleaseManifestError ? error.code : 'release_content_unreadable',
      detail: error instanceof Error ? error.message : String(error)
    };
  }
  if (rebuilt.packageDigest !== manifest.packageDigest) {
    return {
      ok: false,
      reason: 'release_content_mismatch',
      detail: `staging tree hashes to ${rebuilt.packageDigest.slice(0, 12)}…, manifest says ${manifest.packageDigest.slice(0, 12)}…`
    };
  }
  return { ok: true };
}
