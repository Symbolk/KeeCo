import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { SecurityScopedFolders } from '../apps/desktop/src/security-scoped-folders.js';

const roots: string[] = [];
async function location() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-folder-grants-'));
  roots.push(root);
  return join(root, 'bookmarks.encrypted');
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

// Tests storage/lifecycle rules. Actual Keychain and MAS access are verified by
// the separately signed-app acceptance; this adapter is not OS permission proof.
function storage() {
  const key = randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString(value: string) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    decryptString(value: Buffer) {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString(
        'utf8'
      );
    }
  };
}

it('persists encrypted grants, restores them once and balances leases across replacement and shutdown', async () => {
  const file = await location();
  const cipher = storage();
  const releases: ReturnType<typeof vi.fn>[] = [];
  const start = vi.fn((_bookmark: string) => {
    const release = vi.fn();
    releases.push(release);
    return release;
  });
  const first = new SecurityScopedFolders(file, cipher, start, vi.fn());
  await first.restore();
  await Promise.all([
    first.remember('/selected/project', 'grant-one'),
    first.remember('/selected/other', 'grant-two')
  ]);
  await first.remember('/selected/project', 'grant-renewed');
  expect(releases[0]).toHaveBeenCalledTimes(1);
  expect((await readFile(file)).includes(Buffer.from('grant-renewed'))).toBe(false);
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  await first.close();
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
  start.mockClear();
  const second = new SecurityScopedFolders(file, cipher, start, vi.fn());
  await second.restore();
  expect(start.mock.calls.map((call) => call[0])).toEqual(['grant-renewed', 'grant-two']);
  await second.close();
});

it('keeps other grants usable after revocation and repairs only through a new chooser receipt', async () => {
  const file = await location();
  const cipher = storage();
  const first = new SecurityScopedFolders(file, cipher, () => () => {}, vi.fn());
  await first.remember('/selected/project', 'revoked');
  await first.remember('/selected/other', 'valid');
  await first.close();
  const unavailable = vi.fn();
  const second = new SecurityScopedFolders(
    file,
    cipher,
    (bookmark) => {
      if (bookmark === 'revoked') throw new Error('OS revoked permission');
      return () => {};
    },
    unavailable
  );
  await second.restore();
  expect(unavailable).toHaveBeenCalledTimes(1);
  await expect(second.remember('/selected/project', undefined)).rejects.toThrow(
    'folder_grant_missing'
  );
  await second.remember('/selected/project', 'fresh');
  expect(JSON.parse(cipher.decryptString(await readFile(file)))).toEqual([
    { path: '/selected/project', bookmark: 'fresh' },
    { path: '/selected/other', bookmark: 'valid' }
  ]);
  await second.close();
});

it('fails closed on unavailable encryption and corrupt storage without overwriting receipts', async () => {
  const file = await location();
  const cipher = storage();
  const unavailable = new SecurityScopedFolders(
    file,
    { ...cipher, isEncryptionAvailable: () => false },
    vi.fn(),
    vi.fn()
  );
  await expect(unavailable.remember('/selected/project', 'grant')).rejects.toThrow(
    'keychain_unavailable'
  );
  await writeFile(file, 'corrupt');
  const corrupt = new SecurityScopedFolders(file, cipher, vi.fn(), vi.fn());
  await expect(corrupt.restore()).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe('corrupt');
});
