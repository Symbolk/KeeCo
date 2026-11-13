import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { loopbackPeer } from './fixtures/mcp-installed/helpers.js';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

// Real local composition and loopback protocol/storage verification; no model request.
it('restores approved MCP installations after restart without blocking local apps or restoring withdrawn access', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-app-recovery-'));
  const key = randomBytes(32);
  const peer = await loopbackPeer();
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_app_recovery'
    },
    runtime: { workspaceId: 'personal' },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let release: (() => void) | undefined;
  let host = await startPersonalLocal(config, options);
  try {
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_app_recovery=${boot.token}`
    };
    const get = (url: string) => host.app.inject({ url, headers });
    const post = async (url: string, payload: Record<string, unknown>, status = 200) => {
      const response = await host.app.inject({ method: 'POST', url, headers, payload });
      expect(response.statusCode, response.body).toBe(status);
      return response.json();
    };
    const yaml = (
      await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url), 'utf8')
    ).replace('names: [search]', 'names: [echo]');
    const { app, version } = await post(
      '/api/v1/applications',
      {
        visibility: 'owner',
        package: { files: [{ path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') }] }
      },
      201
    );
    await post(`/api/v1/applications/${app.id}/publish`, {
      versionId: version.id,
      expectedRevision: app.publication.revision
    });
    const install = async (requestKey: string) => {
      const requested = await post(
        '/api/v1/applications/installations',
        {
          requestKey,
          appId: app.id,
          versionId: version.id,
          configuration: {}
        },
        202
      );
      const path = `/api/v1/applications/installations/${requested.id}`;
      const connection = await post(path + '/mcp/knowledge', {
        expectedInstallationRevision: requested.controlRevision,
        expectedRevision: null,
        transport: {
          kind: 'http',
          url: peer.url,
          addresses: ['127.0.0.1'],
          allowPrivateNetwork: true
        },
        profile: '2026-07-28',
        tools: ['echo'],
        credentials: {}
      });
      const ready = await post(path + '/connections', {
        expectedRevision: requested.controlRevision,
        key: 'knowledge-service',
        authority: { service: 'keeco.mcp', reference: connection.id },
        configuration: {}
      });
      expect(ready.observedState).toBe('ready');
      return { ready, path, connection, capability: (await get(path + '/capabilities')).json()[0] };
    };
    const active = await install('restart-active');
    const disabled = await install('restart-disabled');
    const revoked = await install('restart-revoked');
    const removed = await install('restart-removed');
    await post(disabled.path + '/control', {
      expectedRevision: disabled.ready.controlRevision,
      action: 'disable'
    });
    await post(revoked.path + '/mcp/knowledge/revoke', {
      expectedRevision: revoked.connection.revision
    });
    await post(removed.path + '/control', {
      expectedRevision: removed.ready.controlRevision,
      action: 'uninstall'
    });
    expect(peer.calls).toHaveLength(0);
    await host.close();
    const previousLists = peer.lists;
    peer.listGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Startup must return while remote discovery is blocked. Local notifications
    // remain usable and recovery creates no tools/call or new permission grant.
    host = await startPersonalLocal(config, options);
    await expect.poll(() => peer.lists).toBeGreaterThan(previousLists);
    const notifications = await get('/api/v1/notifications');
    expect(notifications.statusCode, notifications.body).toBe(200);
    expect((await get(active.path + '/capabilities')).json()).toEqual([]);
    const owner = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const applications = host.runtime.context.appStore.applications;
    expect(
      await applications.resolveCapability(
        owner,
        active.ready.id,
        active.capability.installationRevisionId,
        active.capability.id
      )
    ).toBeNull();
    release!();
    peer.listGate = null;
    await expect.poll(async () => (await get(active.path + '/capabilities')).json().length).toBe(1);
    const current = (await get(active.path + '/capabilities')).json()[0];
    expect(current.installationId).toBe(active.ready.id);
    expect(current.versionId).toBe(version.id);
    expect(current.id).not.toBe(active.capability.id);
    expect(current.installationRevisionId).not.toBe(active.capability.installationRevisionId);
    expect(current.availability.state).toBe('authorization-required');
    await expect
      .poll(() =>
        host.runtime.harness.capabilityCatalog
          .list()
          .some((item) => item.id === `app.${current.id}` && item.registered)
      )
      .toBe(true);
    expect(
      host.runtime.harness.capabilityCatalog
        .list()
        .some((item) => item.id === `app.${active.capability.id}` && item.registered)
    ).toBe(false);
    await applications.recoverHost(owner, active.ready.target);
    expect(peer.lists).toBe(previousLists + 1);
    expect(peer.calls).toHaveLength(0);
    expect((await get(disabled.path)).json().desiredState).toBe('disabled');
    expect((await get(removed.path)).json().desiredState).toBe('uninstalled');
    expect((await get(revoked.path)).json()).toMatchObject({
      observedState: 'failed',
      effective: null,
      failure: { code: 'connection-required' }
    });
    for (const item of [disabled, removed, revoked])
      expect((await get(item.path + '/capabilities')).json()).toEqual([]);
    const installed = (await get(active.path)).json();
    await post(active.path + '/control', {
      expectedRevision: installed.controlRevision,
      action: 'disable'
    });
    await host.close();
    host = await startPersonalLocal(config, options);
    await host.runtime.context.appStore.applications.recoverHost(owner, active.ready.target);
    expect((await get(active.path)).json().desiredState).toBe('disabled');
    expect((await get(active.path + '/capabilities')).json()).toEqual([]);
    expect(peer.lists).toBe(previousLists + 1);
    expect(peer.calls).toHaveLength(0);
  } finally {
    release?.();
    await host.close();
    await peer.close();
    await rm(root, { recursive: true, force: true });
  }
}, 45000);
