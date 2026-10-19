import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { deriveHostId, nodeSecretsCrypto } from '@keeco/secrets';
import {
  createProviderBackedHostIdentity,
  startPersonalLocal,
  type LocalHostKeyChannel,
  type PersonalLocalRuntime
} from '../apps/api/src/local-entry.js';

/**
 * Trusted host identity at the composition root (A02 slice 14's frozen port,
 * wired 2026-10-18 — the three-chain audit's real gap: the port existed with
 * zero composition consumers). WRITTEN, NOT RUN; A05 executes it in the
 * unified isolated verification phase.
 *
 * The port's own semantics (deterministic derivation KAT, witness AAD domain
 * separation, three-valued verdicts, fail-closed boot) are pinned by A02's
 * tests/personal-local-host-identity.test.ts; these cases pin the COMPOSITION
 * seam only:
 *   - the real entry exposes hostIdentity over the SAME key channel secrets
 *     reads, and its hostId is exactly deriveHostId(active key material) —
 *     identity and encryption agree on the active key by construction;
 *   - absence is honest: no hostKey channel ⇒ no identity field at all;
 *   - rotation lands on the NEXT call (cache keyed by the provider's active
 *     keyId): new key ⇒ new hostId, historical() keeps the retired identity;
 *   - reads fail closed with the typed SecretsError codes, never a
 *     temporary identity;
 *   - a witness issued through the composed instance round-trips verified.
 */

const keyIdOf = (key: Uint8Array): string =>
  createHash('sha256').update(key).digest('hex').slice(0, 16);

const memoryVault = (): LocalHostKeyChannel => {
  const key = new Uint8Array(randomBytes(32));
  return {
    id: 'test-memory-vault',
    state: async () => 'available',
    current: async () => ({ keyId: keyIdOf(key), key: new Uint8Array(key) }),
    historical: async () => null,
    close: async () => {}
  };
};

/** Vault with a real rotation window: rotate() retires the active key newest-first. */
const rotatingVault = () => {
  let active = new Uint8Array(randomBytes(32));
  let retired: Uint8Array[] = [];
  const provider: LocalHostKeyChannel = {
    id: 'test-rotating-vault',
    state: async () => 'available',
    current: async () => ({ keyId: keyIdOf(active), key: new Uint8Array(active) }),
    historical: async (keyId: string) => {
      const found = retired.find((candidate) => keyIdOf(candidate) === keyId);
      return found === undefined ? null : { keyId, key: new Uint8Array(found) };
    },
    retiredKeyIds: async () => retired.map((candidate) => keyIdOf(candidate)),
    rotate: async (next) => {
      retired = [active, ...retired];
      active = new Uint8Array(next.key);
    },
    close: async () => {}
  };
  return { provider, activeKey: () => new Uint8Array(active) };
};

describe('composition: trusted host identity over the host key channel', () => {
  let directory: string;
  const runtimes: PersonalLocalRuntime[] = [];

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-host-identity-comp-'));
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
  });

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  const start = async (hostKey?: LocalHostKeyChannel): Promise<PersonalLocalRuntime> => {
    while (runtimes.length) await runtimes.pop()!.close();
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config, hostKey === undefined ? {} : { hostKey });
    runtimes.push(runtime);
    return runtime;
  };

  it('exposes hostIdentity through the real entry, hostId = deriveHostId(active key)', async () => {
    const vault = memoryVault();
    const runtime = await start(vault);
    expect(runtime.hostIdentity).toBeDefined();
    const identity = await runtime.hostIdentity!.resolve();
    const info = identity.current();
    // Deterministic derivation pinned THROUGH the composition: the hostId is
    // exactly the port's formula over the provider's active material, and the
    // keyId matches the keyring slot id (sha256 prefix) — identity and
    // encryption read the same key.
    const material = await vault.current();
    expect(info).toEqual({
      hostId: deriveHostId(nodeSecretsCrypto, material.key),
      keyId: keyIdOf(material.key)
    });
    expect(info.hostId).toMatch(/^h1_[0-9a-f]{64}$/);
    await expect(runtime.hostIdentity!.hostId()).resolves.toBe(info.hostId);
  });

  it('honestly omits hostIdentity when no host key channel exists', async () => {
    const runtime = await start();
    expect(runtime.hostKey).toBeUndefined();
    expect(runtime.secrets).toBeUndefined();
    expect(runtime.hostIdentity).toBeUndefined();
  });

  it('rebuilds on rotation: new key ⇒ new hostId, historical keeps the retired identity', async () => {
    const { provider, activeKey } = rotatingVault();
    const adapter = createProviderBackedHostIdentity(provider);

    const first = await adapter.resolve();
    const firstInfo = first.current();
    expect(first.historical()).toEqual([]);

    // Same active keyId ⇒ the cached instance, not a rebuild.
    await expect(adapter.resolve()).resolves.toBe(first);

    // Rotate to a genuinely NEW key — fresh material ⇒ fresh identity.
    const nextKey = new Uint8Array(randomBytes(32));
    await provider.rotate!({ keyId: keyIdOf(nextKey), key: nextKey });
    expect(activeKey()).toEqual(nextKey);
    const second = await adapter.resolve();
    expect(second).not.toBe(first); // cache keyed by the provider's active keyId
    const secondInfo = second.current();
    expect(secondInfo.hostId).not.toBe(firstInfo.hostId);
    expect(secondInfo.hostId).toBe(deriveHostId(nodeSecretsCrypto, nextKey));
    // The retired key's identity stays queryable through the window, oldest
    // last — mirroring the SecretsBox keyring semantics.
    expect(second.historical().map((info) => info.hostId)).toEqual([firstInfo.hostId]);
    // A witness minted under the RETIRED key still proves that historical
    // identity existed (weight is the caller's policy, not ours).
    const retiredWitness = first.issueWitness('retired-challenge');
    expect(second.verifyWitness('retired-challenge', retiredWitness)).toBe('verified');
  });

  it('fails closed with the typed code when the provider is locked — never a temporary identity', async () => {
    const locked: LocalHostKeyChannel = {
      id: 'test-locked-vault',
      state: async () => 'locked',
      current: async () => {
        throw new Error('unreachable in tests');
      },
      historical: async () => null,
      close: async () => {}
    };
    const adapter = createProviderBackedHostIdentity(locked);
    await expect(adapter.resolve()).rejects.toMatchObject({ code: 'secret_key_locked' });
    await expect(adapter.hostId()).rejects.toMatchObject({ code: 'secret_key_locked' });
  });

  it('round-trips a witness through the composed instance', async () => {
    const { provider } = rotatingVault();
    const identity = await createProviderBackedHostIdentity(provider).resolve();
    const witness = identity.issueWitness('composition-challenge');
    expect(witness.hostId).toBe(identity.current().hostId);
    expect(identity.verifyWitness('composition-challenge', witness)).toBe('verified');
    expect(identity.verifyWitness('other-challenge', witness)).toBe('rejected');
  });

  it('skips closed rotation-window slots and dedupes repeated retired ids', async () => {
    let active = new Uint8Array(randomBytes(32));
    const retiredKeys = [new Uint8Array(randomBytes(32))];
    const provider: LocalHostKeyChannel = {
      id: 'test-window-vault',
      state: async () => 'available',
      current: async () => ({ keyId: keyIdOf(active), key: new Uint8Array(active) }),
      // historical() null = the slot is fully retired/unknown: the window has
      // closed, the identity is honestly absent from the keyring.
      historical: async (keyId: string) =>
        retiredKeys.some((candidate) => keyIdOf(candidate) === keyId)
          ? { keyId, key: new Uint8Array(retiredKeys.find((c) => keyIdOf(c) === keyId)!) }
          : null,
      // Duplicates + an unknown id: the adapter must dedupe by keyId and skip
      // the closed slot without error.
      retiredKeyIds: async () => {
        const known = retiredKeys.map((candidate) => keyIdOf(candidate));
        return [...known, ...known, 'fully-retired-slot'];
      },
      rotate: async (next) => {
        retiredKeys.unshift(active);
        active = new Uint8Array(next.key);
      },
      close: async () => {}
    };
    const identity = await createProviderBackedHostIdentity(provider).resolve();
    expect(identity.historical()).toHaveLength(1);
  });
});
