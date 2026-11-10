import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { InMemoryCredentialStore } from '@keeco/credentials';
import {
  ExternalAppData,
  type ExternalAppDataStorage,
  type ExternalAppDataCommitGuard
} from '../apps/api/src/external-app-data.js';

const commit: ExternalAppDataCommitGuard = async (_binding, _action, _scope, _reader, task) =>
  task();

function fixture() {
  const credentials = new InMemoryCredentialStore();
  const rows = new Map<string, string>();
  const key = (installation: string, partition: string, resource: string) =>
    JSON.stringify([installation, partition, resource]);
  let cleanupFails = false;
  const storage: ExternalAppDataStorage = {
    async read(i, p, r) {
      return rows.get(key(i, p, r)) ?? null;
    },
    async write(i, p, r, value) {
      rows.set(key(i, p, r), value);
    },
    async clear(i, partition) {
      if (cleanupFails) throw new Error('disk unavailable');
      for (const k of rows.keys()) {
        const [installation, p] = JSON.parse(k);
        if (installation === i && (partition === undefined || p === partition)) rows.delete(k);
      }
    }
  };
  const binding = {
    installationId: newEntityId(),
    tenantId: newEntityId(),
    owner: { kind: 'local-owner' as const, id: newEntityId() },
    providerAppId: newEntityId(),
    externalAccountId: newEntityId()
  };
  let permitted = true;
  const authority = async () => {
    if (!permitted) throw new Error('access revoked');
  };
  const data = new ExternalAppData(credentials, storage, authority, commit);
  return {
    credentials,
    rows,
    storage,
    data,
    binding,
    key,
    revoke: () => {
      permitted = false;
    },
    failCleanup: (value: boolean) => {
      cleanupFails = value;
    }
  };
}

describe('external application encrypted data', () => {
  it('does not publish data when the final authority commit guard rejects the write', async () => {
    const f = fixture();
    await f.data.provision(f.binding);
    const guarded = new ExternalAppData(
      f.credentials,
      f.storage,
      async () => {},
      async () => {
        throw new Error('commit revoked');
      }
    );
    await expect(guarded.write(f.binding, '', 'file', new Uint8Array([1]))).rejects.toThrow(
      'commit revoked'
    );
    expect(f.rows.size).toBe(0);
  });
  it('isolates keys per installation and binds ciphertext to identity and resource', async () => {
    const f = fixture();
    const a = f.binding,
      b = { ...a, installationId: newEntityId() };
    await f.data.provision(a);
    await f.data.provision(b);
    await f.data.write(a, '', 'calendar/event', new TextEncoder().encode('private appointment'));
    const cipher = f.rows.get(f.key(a.installationId, '', 'calendar/event'))!;
    expect(cipher).not.toContain('private appointment');
    f.rows.set(f.key(b.installationId, '', 'calendar/event'), cipher);
    await expect(f.data.read(b, '', 'calendar/event')).rejects.toThrow('external_app_data_corrupt');
    f.rows.set(f.key(a.installationId, '', 'different'), cipher);
    await expect(f.data.read(a, '', 'different')).rejects.toThrow('external_app_data_corrupt');
    await expect(
      f.data.read({ ...a, externalAccountId: newEntityId() }, '', 'calendar/event')
    ).rejects.toThrow('external_app_binding_mismatch');
    expect(
      new TextDecoder().decode((await f.data.read(a, '', 'calendar/event')) ?? undefined)
    ).toBe('private appointment');
  });

  it('rejects tampered ciphertext without exposing plaintext', async () => {
    const f = fixture();
    await f.data.provision(f.binding);
    await f.data.write(f.binding, '', 'file', new Uint8Array([1, 2, 3]));
    const address = f.key(f.binding.installationId, '', 'file');
    const value = JSON.parse(f.rows.get(address)!);
    value.tag = 'AAAAAAAAAAAAAAAAAAAAAA==';
    f.rows.set(address, JSON.stringify(value));
    await expect(f.data.read(f.binding, '', 'file')).rejects.toThrow('external_app_data_corrupt');
  });

  it('persists revoked state before failed cleanup and never regenerates a destroyed key', async () => {
    const f = fixture();
    await f.data.provision(f.binding);
    await f.data.write(f.binding, '', 'file', new Uint8Array([1]));
    f.failCleanup(true);
    await expect(f.data.destroy(f.binding)).rejects.toThrow('disk unavailable');
    const restarted = new ExternalAppData(f.credentials, f.storage, async () => {}, commit);
    await expect(restarted.read(f.binding, '', 'file')).rejects.toThrow(
      'external_app_data_revoked'
    );
    await expect(restarted.provision(f.binding)).rejects.toThrow('external_app_data_revoked');
    f.failCleanup(false);
    await restarted.destroy(f.binding);
    expect(f.rows.size).toBe(0);
  });

  it('removes one member partition without destroying a shared installation', async () => {
    const f = fixture();
    const memberA = newEntityId(),
      memberB = newEntityId();
    await f.data.provision(f.binding);
    await f.data.write(f.binding, memberA, 'file', new Uint8Array([1]));
    await f.data.write(f.binding, memberB, 'file', new Uint8Array([2]));
    await f.data.clearPrivatePartition(f.binding, memberA);
    expect(await f.data.read(f.binding, memberA, 'file')).toBeNull();
    expect(await f.data.read(f.binding, memberB, 'file')).toEqual(new Uint8Array([2]));
  });

  it('rechecks current authority after storage yields before revealing plaintext', async () => {
    const f = fixture();
    await f.data.provision(f.binding);
    await f.data.write(f.binding, '', 'file', new Uint8Array([1]));
    const originalRead = f.storage.read;
    f.storage.read = async (...args) => {
      const value = await originalRead(...args);
      f.revoke();
      return value;
    };
    await expect(f.data.read(f.binding, '', 'file')).rejects.toThrow('access revoked');
  });

  it('rechecks domain permission if it changes while the final key lookup is pending', async () => {
    const f = fixture();
    await f.data.provision(f.binding);
    await f.data.write(f.binding, '', 'file', new Uint8Array([1]));
    const originalRead = f.credentials.readRecord.bind(f.credentials);
    f.credentials.readRecord = async (...args) => {
      const activeKey = await originalRead(...args);
      f.revoke();
      return activeKey;
    };
    await expect(f.data.read(f.binding, '', 'file')).rejects.toThrow('access revoked');
  });
});

it('rejects malformed Unicode resource names instead of aliasing distinct authorization resources', async () => {
  const f = fixture();
  await f.data.provision(f.binding);
  await expect(f.data.write(f.binding, '', 'doc/\uD800', new Uint8Array([9]))).rejects.toThrow();
  await expect(f.data.read(f.binding, '', 'doc/\uD801')).rejects.toThrow();
  expect(f.rows.size).toBe(0);
  await f.data.write(f.binding, '', 'doc/🐨', new Uint8Array([1]));
  expect(await f.data.read(f.binding, '', 'doc/🐨')).toEqual(new Uint8Array([1]));
});
