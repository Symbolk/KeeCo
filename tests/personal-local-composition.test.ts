import type { InjectOptions } from 'fastify';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { MaterialTransfer } from '@keeco/artifacts';
import type { RemoteDelegationExecutionPort } from '@keeco/session';
import {
  cordisHost,
  personalLocalBundle,
  personalLocalProfile,
  personalLocalRegistrations
} from '@keeco/plugins';
import {
  startPersonalLocal,
  type LocalHostKeyChannel,
  type PersonalLocalRuntime
} from '../apps/api/src/local-entry.js';

/**
 * Personal-local composition shape (interfaces.md §6–§7) — sources only,
 * never executed during development (write-only until A05's unified isolated
 * verification). Pins the frozen profile rows, the bundle identity/peers, and
 * the mount order whose reverse disposal closes the single SQLite owner AFTER
 * its borrowers (owner mounts first ⇒ owner disposes last).
 *
 * The boot block below exercises the REAL entry over a temp data root: the
 * EC-05a MaterialTransfer composition (three real owners), and the EC-06a
 * target-side honesty rule — the delegation transport routes exist ONLY when
 * the host injected a real execution port (absent ⇒ 404, never a fake
 * accept-and-reject surface).
 */

describe('personal-local composition', () => {
  it('declares the unified connector and local service profile', () => {
    expect(personalLocalProfile.map((entry) => entry.id)).toEqual([
      'keeco-whiteboard',
      'keeco-coding',
      'KeeCoMem',
      'keeco-speech',
      'keeco-meeting',
      'keeco-meeting-agenda',
      'keeco-connector-feishu',
      'keeco-connector-tencent-meeting',
      'keeco-credentials',
      'keeco-connections',
      'keeco-connector-devices',
      'keeco-host-network',
      'keeco-device-discovery',
      'keeco-peer-connections',
      'keeco-connector-http-request',
      'keeco-connector-github',
      'keeco-connector-gitee',
      'personal-local-storage',
      'personal-local-sessions',
      'personal-local-model-catalog'
    ]);
    expect(personalLocalBundle.id).toBe('@keeco/personal-local');
    expect(personalLocalBundle.version).toBe('0.1.0');
    expect(personalLocalBundle.peers).toEqual(cordisHost);
  });

  it('mounts the owner first so reverse disposal closes the database last', () => {
    const registrations = personalLocalRegistrations('/tmp/keeco.sqlite3');
    // A1 default: storage + sessions only — the model-catalog row is an A2 slice.
    expect(registrations.map((registration) => registration.name)).toEqual([
      '@keeco/storage-sqlite',
      '@keeco/personal-local-sessions'
    ]);
    const withCatalog = personalLocalRegistrations('/tmp/keeco.sqlite3', { modelCatalog: true });
    expect(withCatalog.map((registration) => registration.name)).toEqual([
      '@keeco/storage-sqlite',
      '@keeco/personal-local-sessions',
      '@keeco/personal-local-model-catalog'
    ]);
  });
});

describe('personal-local boot composition (real entry)', () => {
  let directory: string;
  const runtimes: PersonalLocalRuntime[] = [];

  afterAll(async () => {
    for (const runtime of runtimes) await runtime.close().catch(() => undefined);
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  const boot = async (
    options: Parameters<typeof startPersonalLocal>[1] = {}
  ): Promise<{
    runtime: PersonalLocalRuntime;
    tenantId: string;
    cookie: () => NonNullable<InjectOptions['headers']>;
  }> => {
    while (runtimes.length) await runtimes.pop()!.close();
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config, options);
    runtimes.push(runtime);
    const bootstrap = await runtime.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'composition-test'
    });
    return {
      runtime,
      tenantId: bootstrap.tenantId,
      cookie: () => ({
        host: '127.0.0.1',
        cookie: `${config.identity.cookieName}=${bootstrap.login.token}`
      })
    };
  };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-composition-'));
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  cookieName: keeco_composition_isolated',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
  });

  it('composes MaterialTransfer from the three real owners and stays delegation-less by default', async () => {
    const { runtime, cookie } = await boot();
    expect(runtime.materials).toBeInstanceOf(MaterialTransfer);
    expect(runtime.delegationTarget).toBeUndefined();

    const discovery = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/connectors/devices/discovery/interfaces',
      headers: { ...cookie(), origin: 'http://127.0.0.1' }
    });
    expect(discovery.statusCode).toBe(200);
    expect(Array.isArray(discovery.json().addresses)).toBe(true);

    const unknownInterface = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/connectors/devices/discovery/scan',
      headers: { ...cookie(), origin: 'http://127.0.0.1' },
      payload: { interfaceName: 'keeco-isolated-missing-interface', address: '192.0.2.10' }
    });
    expect(unknownInterface.statusCode).toBe(503);
    expect(unknownInterface.json().error.code).toBe('discovery_interface_unavailable');

    const anonymous = await runtime.app.inject({
      headers: { host: '127.0.0.1' },
      method: 'POST',
      url: '/api/v1/delegation-orders',
      payload: { protocolVersion: 1, tenantId: 't', identity: {}, payload: {} }
    });
    expect(anonymous.statusCode).toBe(401);

    // Authenticated but NOT mounted: the honest absence is a 404, not a fake
    // accept-and-reject surface (§9.6).
    const absent = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/delegation-orders',
      headers: await cookie(),
      payload: { protocolVersion: 1, tenantId: 't', identity: {}, payload: {} }
    });
    expect(absent.statusCode).toBe(404);
  });

  it('mounts the delegation target side only when the host injects a real execution port', async () => {
    const scripted: RemoteDelegationExecutionPort = {
      submit: async (order) => ({ outcome: 'submitted', runId: `run-${order.orderKey}` }),
      cancel: async () => ({ outcome: 'requested' }) as const,
      inspect: async () => null,
      loadResult: async () => null
    };
    const { runtime, tenantId, cookie } = await boot({
      delegationTarget: { execution: scripted, retentionMs: 60_000 }
    });
    expect(runtime.delegationTarget).toBeDefined();

    // Full path through the real inbox + facade: authenticated by the real
    // local session, scoped to the real tenant, admitted by the scripted
    // execution seam — the exact shape the A04 AgentRun binding will fill.
    const response = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/delegation-orders',
      headers: cookie(),
      payload: {
        protocolVersion: 1,
        tenantId,
        identity: {
          orderKey: 'composition-order-1',
          initiatorScope: 'edge:device-test',
          initiatorSeq: 1,
          orderDigest: 'digest-composition-1'
        },
        payload: {
          taskPrompt: 'Composition boot check',
          resultSchema: null,
          context: null,
          authorityCeiling: null,
          hardDeadline: Date.now() + 60_000,
          budgetReference: null,
          materialsDigest: null,
          sessionRef: 'ses-boot',
          delegationRef: 'dlg-boot'
        }
      }
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.kind).toBe('created');
    expect(body.receipt.state).toBe('accepted');
    expect(body.receipt.runId).toBe('run-composition-order-1');

    // A version the entry does not list fails visibly even on the mounted
    // face — with a fully valid order behind it (the gate runs after parse,
    // before any admission).
    const future = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/delegation-orders',
      headers: cookie(),
      payload: {
        protocolVersion: 7,
        tenantId,
        identity: {
          orderKey: 'composition-order-future',
          initiatorScope: 'edge:device-test',
          initiatorSeq: 2,
          orderDigest: 'digest-composition-future'
        },
        payload: {
          taskPrompt: 'Future version probe',
          resultSchema: null,
          context: null,
          authorityCeiling: null,
          hardDeadline: Date.now() + 60_000,
          budgetReference: null,
          materialsDigest: null,
          sessionRef: 'ses-boot',
          delegationRef: 'dlg-boot'
        }
      }
    });
    expect(future.statusCode).toBe(400);
    expect(future.json().error.code).toBe('delegation_version_unsupported');

    // 03b device-credential path over the REAL identity owner: a credential
    // this host has never paired is a typed deny (403 + reason) — never a
    // session fallback, never a silent pass. No cookie is presented.
    const deviceDenied = await runtime.app.inject({
      method: 'POST',
      url: '/api/v1/delegation-orders',
      headers: { host: '127.0.0.1', authorization: 'Bearer not-a-paired-device-key' },
      payload: {
        protocolVersion: 1,
        tenantId,
        identity: {
          orderKey: 'composition-order-device',
          initiatorScope: 'edge:device-test',
          initiatorSeq: 3,
          orderDigest: 'digest-composition-device'
        },
        payload: {
          taskPrompt: 'Unpaired device probe',
          resultSchema: null,
          context: null,
          authorityCeiling: null,
          hardDeadline: Date.now() + 60_000,
          budgetReference: null,
          materialsDigest: null,
          sessionRef: 'ses-boot',
          delegationRef: 'dlg-boot'
        }
      }
    });
    expect(deviceDenied.statusCode).toBe(403);
    const deniedBody = deviceDenied.json();
    expect(deniedBody.error.code).toBe('delegation_principal_denied');
    expect(deniedBody.error.reason).toBe('unknown_credential');
  });
});

describe('personal-local host vault channel (A05 startup protocol wiring)', () => {
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-hostkey-'));
    await writeFile(
      join(directory, 'local.yaml'),
      [
        'logging:',
        '  level: silent',
        'identity:',
        '  mode: local-default',
        '  cookieName: keeco_composition_isolated',
        '  localOrigin: http://127.0.0.1',
        'personal:',
        `  dataRoot: ${join(directory, 'data')}`,
        ''
      ].join('\n'),
      'utf8'
    );
  });

  afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  /** Structural fake of the desktop vault channel (class privates must not leak). */
  const fakeVault = (keyId: string): { channel: LocalHostKeyChannel; closed: () => boolean } => {
    let closed = false;
    const key = new Uint8Array(32).fill(7);
    const channel: LocalHostKeyChannel = {
      state: async () => 'available',
      current: async () => ({ keyId, key }),
      historical: async () => null,
      close: async () => {
        closed = true;
      }
    };
    return { channel, closed: () => closed };
  };

  it('reports secrets honestly unavailable with the launch-shape reason on a bare boot', async () => {
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config);
    try {
      expect(runtime.secrets).toBeUndefined();
      expect(runtime.hostKey).toBeUndefined();
      const status = await runtime.app.inject({
        method: 'GET',
        url: '/api/v1/system/local-runtime',
        headers: { host: '127.0.0.1' }
      });
      const secrets = status
        .json()
        .capabilities.find((row: { domain: string }) => row.domain === 'secrets');
      // The old 'host-key-provider-pending' reason is retired with the wiring:
      // a launch without --host-control is a configuration fact, not a pending
      // promise, and the reason code now names it.
      expect(secrets).toEqual({
        domain: 'secrets',
        state: 'unavailable',
        reason: 'host-control-not-configured'
      });
    } finally {
      await runtime.close();
    }
  });

  it('resolves the key ring through SecretsAccess and reports the domain available', async () => {
    const vault = fakeVault('k-composition');
    const config = await loadConfig(join(directory, 'local.yaml'));
    const runtime = await startPersonalLocal(config, { hostKey: vault.channel });
    try {
      expect(runtime.hostKey).toBe(vault.channel);
      expect(runtime.secrets).toBeDefined();
      // The boot probe already resolved once; box() returns the SAME cached
      // SecretsBox and it actually seals/opens — the capability claim is
      // backed by working crypto, not by a flag.
      const box = await runtime.secrets!.box();
      const sealed = box.encrypt('composition-host-key-check');
      expect(box.decrypt(sealed)).toBe('composition-host-key-check');
      const status = await runtime.app.inject({
        method: 'GET',
        url: '/api/v1/system/local-runtime',
        headers: { host: '127.0.0.1' }
      });
      const secrets = status
        .json()
        .capabilities.find((row: { domain: string }) => row.domain === 'secrets');
      expect(secrets).toEqual({ domain: 'secrets', state: 'available' });
    } finally {
      await runtime.close();
      // Channel closes LAST, after the composition — and exactly once.
      expect(vault.closed()).toBe(true);
    }
  });

  it('refuses to boot when the configured vault cannot serve a key', async () => {
    const broken: LocalHostKeyChannel = {
      state: async () => 'unsupported',
      current: async () => {
        throw new Error('unreachable in this state');
      },
      historical: async () => null,
      close: async () => undefined
    };
    const config = await loadConfig(join(directory, 'local.yaml'));
    // Fail-closed startup: a desktop host that names a vault but cannot serve
    // its key never gets a degraded backend with a dev-key fallback — the
    // typed SecretsError aborts boot before any composition exists.
    await expect(startPersonalLocal(config, { hostKey: broken })).rejects.toThrow(/unsupported/u);
  });
});
