import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  OsKeyVault,
  VaultError,
  isCanonicalMasterKey,
  type SafeStorageLike
} from '../apps/desktop/src/vault.js';

/**
 * Desktop OS-keychain vault (A05, Electron-free).
 *
 * `safeStorage` is injected, so the vault's own rules are asserted without an
 * Electron process. What matters for acceptance:
 *
 * 1. unavailable keychains fail closed — no plaintext file, no dev-key
 *    fallback, and Linux `basic_text` is not a keychain;
 * 2. the on-disk entry is a `safeStorage` ciphertext envelope (never the key),
 *    and a corrupt or foreign envelope is a typed storage failure;
 * 3. material is canonical base64 of exactly 32 bytes on both reads and
 *    writes, and a keychain that returns something else is refused;
 * 4. key ids are slot names (no paths), removals are idempotent, and a
 *    missing entry is `host_key_not_found` rather than an empty key.
 *
 * WRITTEN, NOT RUN: development freeze. A05 runs it during unified isolated
 * verification.
 */

const MASTER_KEY = Buffer.alloc(32, 9).toString('base64');

function cipher(value: string): Buffer {
  return Buffer.from(`cipher:${value}`, 'utf8');
}

function plain(value: Buffer): string {
  const text = value.toString('utf8');
  if (!text.startsWith('cipher:')) throw new Error('decrypt failed');
  return text.slice('cipher:'.length);
}

function fakeSafeStorage(
  overrides: {
    available?: boolean;
    backend?: string;
    includeBackend?: boolean;
    encrypt?: (value: string) => Buffer;
    decrypt?: (value: Buffer) => string;
  } = {}
): SafeStorageLike {
  const includeBackend = overrides.includeBackend ?? true;
  return {
    isEncryptionAvailable: () => overrides.available ?? true,
    ...(includeBackend
      ? {
          getSelectedStorageBackend: () =>
            overrides.backend ?? (process.platform === 'linux' ? 'kwallet6' : 'keychain')
        }
      : {}),
    encryptString: (value) => (overrides.encrypt ?? cipher)(value),
    decryptString: (value) => (overrides.decrypt ?? plain)(value)
  };
}

async function errorCode(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof VaultError) return error.code;
    throw error;
  }
  throw new Error('expected a VaultError');
}

describe('OsKeyVault availability', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-vault-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('reports unavailable when the OS encryption service is not available', async () => {
    const vault = new OsKeyVault({
      directory,
      safeStorage: fakeSafeStorage({ available: false }),
      platform: 'darwin'
    });
    expect(await vault.status()).toEqual({
      state: 'unavailable',
      backend: 'os-keychain',
      keyCount: 0,
      reason: 'os_keychain_unavailable'
    });
    expect(await errorCode(vault.put('main', MASTER_KEY))).toBe('host_key_unavailable');
    expect(await errorCode(vault.get('main'))).toBe('host_key_unavailable');
  });

  it('refuses the Linux basic_text backend but accepts libsecret/kwallet', async () => {
    const basic = new OsKeyVault({
      directory,
      safeStorage: fakeSafeStorage({ backend: 'basic_text' }),
      platform: 'linux'
    });
    expect((await basic.status()).reason).toBe('os_keychain_insecure_backend');
    expect(await errorCode(basic.put('main', MASTER_KEY))).toBe('host_key_unavailable');

    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
      const strong = new OsKeyVault({
        directory,
        safeStorage: fakeSafeStorage({ backend }),
        platform: 'linux'
      });
      expect((await strong.status()).state).toBe('available');
    }
  });

  it('treats a Linux backend it cannot identify as unavailable', async () => {
    const vault = new OsKeyVault({
      directory,
      safeStorage: fakeSafeStorage({ includeBackend: false }),
      platform: 'linux'
    });
    expect((await vault.status()).reason).toBe('os_keychain_insecure_backend');
  });
});

describe('OsKeyVault entries', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-vault-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  function vault(
    overrides: Parameters<typeof fakeSafeStorage>[0] = {},
    platform = 'darwin'
  ): OsKeyVault {
    return new OsKeyVault({
      directory,
      safeStorage: fakeSafeStorage(overrides),
      platform
    });
  }

  it('publishes one master across racing vault instances and preserves it on a failed keychain open', async () => {
    const keys = await Promise.all(Array.from({ length: 20 }, () => vault().get('master', true)));
    expect(new Set(keys).size).toBe(1);
    expect(isCanonicalMasterKey(keys[0])).toBe(true);
    const path = join(directory, 'master.key');
    const before = await readFile(path);
    const foreign = vault({
      decrypt: () => {
        throw new Error('wrong test keychain');
      }
    });
    expect(await errorCode(foreign.get('master', true))).toBe('host_key_decrypt_failed');
    expect(await readFile(path)).toEqual(before);
    expect(await vault().get('master')).toBe(keys[0]);
    await writeFile(path, '{broken');
    expect(await errorCode(vault().get('master', true))).toBe('host_key_storage_failed');
    expect(await readFile(path, 'utf8')).toBe('{broken');
  });

  it('round-trips a canonical key through the ciphertext envelope', async () => {
    const store = vault();
    await store.put('main', MASTER_KEY);
    expect(await store.get('main')).toBe(MASTER_KEY);

    const raw = await readFile(join(directory, 'main.key'), 'utf8');
    expect(raw).not.toContain(MASTER_KEY);
    const envelope = JSON.parse(raw) as Record<string, unknown>;
    expect(envelope).toMatchObject({ v: 1, keyId: 'main', cipher: 'safeStorage' });
    expect(Buffer.from(String(envelope['data']), 'base64').toString('utf8')).toBe(
      `cipher:${MASTER_KEY}`
    );
    expect((await store.status()).keyCount).toBe(1);
  });

  it('creates the directory 0700 and the entry 0600 on POSIX', async () => {
    if (process.platform === 'win32') return;
    const store = vault();
    await store.put('main', MASTER_KEY);
    const dirMode = (await stat(directory)).mode & 0o777;
    const fileMode = (await stat(join(directory, 'main.key'))).mode & 0o777;
    expect(dirMode).toBe(0o700);
    expect(fileMode).toBe(0o600);
  });

  it('lists only well-formed slot files, sorted, and ignores foreign entries', async () => {
    const store = vault();
    await store.put('zeta', MASTER_KEY);
    await store.put('alpha', MASTER_KEY);
    await writeFile(join(directory, 'notes.txt'), 'not a key', 'utf8');
    await writeFile(join(directory, 'Upper.key'), 'not a slot', 'utf8');
    await mkdir(join(directory, 'dir.key'));
    expect(await store.list()).toEqual(['alpha', 'zeta']);
    expect((await store.status()).keyCount).toBe(2);
  });

  it('answers host_key_not_found for a missing entry', async () => {
    expect(await errorCode(vault().get('main'))).toBe('host_key_not_found');
    expect(await vault().list()).toEqual([]);
  });

  it('rejects slot names that could escape the vault directory', async () => {
    const store = vault();
    for (const keyId of ['../escape', 'a/b', 'Upper', '', '.hidden', 'x'.repeat(65)]) {
      expect(await errorCode(store.put(keyId, MASTER_KEY))).toBe('host_key_id_invalid');
    }
  });

  it('refuses non-canonical material before touching the keychain', async () => {
    const store = vault({ available: false });
    for (const material of [
      Buffer.alloc(31, 1).toString('base64'),
      Buffer.alloc(33, 1).toString('base64'),
      'not base64 at all',
      `${'A'.repeat(42)}B=`
    ]) {
      expect(await errorCode(store.put('main', material))).toBe('host_key_invalid_material');
    }
    // The refusal happened before availability, so nothing was written.
    expect(await store.list()).toEqual([]);
  });

  it('refuses a keychain that returns undecryptable or non-canonical plaintext', async () => {
    const failing = vault({
      decrypt: () => {
        throw new Error('wrong key');
      }
    });
    await failing.put('main', MASTER_KEY);
    expect(await errorCode(failing.get('main'))).toBe('host_key_decrypt_failed');

    const short = vault({ decrypt: () => 'short' });
    await short.put('main', MASTER_KEY);
    expect(await errorCode(short.get('main'))).toBe('host_key_invalid_material');
  });

  it('refuses corrupt or foreign envelopes as storage failures', async () => {
    const store = vault();
    await mkdir(directory, { recursive: true });

    await writeFile(join(directory, 'broken.key'), 'not json', 'utf8');
    expect(await errorCode(store.get('broken'))).toBe('host_key_storage_failed');

    await writeFile(
      join(directory, 'foreign.key'),
      JSON.stringify({ v: 1, keyId: 'someone-else', cipher: 'safeStorage', data: 'AA==' }),
      'utf8'
    );
    expect(await errorCode(store.get('foreign'))).toBe('host_key_storage_failed');

    await writeFile(
      join(directory, 'wrongcipher.key'),
      JSON.stringify({ v: 1, keyId: 'wrongcipher', cipher: 'plain', data: 'AA==' }),
      'utf8'
    );
    expect(await errorCode(store.get('wrongcipher'))).toBe('host_key_storage_failed');
  });

  it('removes idempotently without requiring the keychain', async () => {
    const store = vault();
    await store.put('main', MASTER_KEY);
    await store.remove('main');
    expect(await store.list()).toEqual([]);
    await store.remove('main');

    const unavailable = vault({ available: false });
    await unavailable.remove('main');
  });
});

describe('isCanonicalMasterKey', () => {
  it('accepts only canonical base64 of exactly 32 bytes', () => {
    expect(isCanonicalMasterKey(MASTER_KEY)).toBe(true);
    expect(isCanonicalMasterKey(Buffer.alloc(31, 1).toString('base64'))).toBe(false);
    expect(isCanonicalMasterKey(`${'A'.repeat(42)}B=`)).toBe(false);
    expect(isCanonicalMasterKey(null)).toBe(false);
    expect(isCanonicalMasterKey(44)).toBe(false);
  });
});
