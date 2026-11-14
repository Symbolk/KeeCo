import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId, isEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { hostPluginBinding } from './helpers/host-plugin.js';

it('composes the store over the host database, authenticates its owner and survives shutdown/restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-app-store-root-'));
  const config = configSchema.parse({
    server: { host: '127.0.0.1', port: 4310 },
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_app_store_owner'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const key = randomBytes(32);
  const options = {
    userTerminalHome: join(root, 'terminal-home'),
    hostKey: {
      id: 'isolated-app-store',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  const headers = { host: '127.0.0.1', origin: 'http://127.0.0.1' };
  const path = '/api/v1/plugin-resources/management/items';
  const input = {
    kind: 'skill',
    name: 'Private draft',
    summary: 'Private schedule',
    publisherName: 'Owner',
    visibility: 'owner'
  };
  try {
    host = await startPersonalLocal(config, options);
    expect((await host.app.inject({ url: path, headers })).statusCode).toBe(401);
    const boot = await host.app.inject({
      method: 'POST',
      url: '/api/v1/auth/local-host',
      headers: {
        ...headers,
        'x-keeco-local-bootstrap': '1',
        'x-keeco-local-proof': host.issueLocalBootstrapProof()
      }
    });
    expect(boot.statusCode, boot.body).toBe(200);
    const cookie = String(boot.headers['set-cookie']).split(';')[0]!;
    const authorized = { ...headers, cookie };
    const browseNative = () =>
      host!.app.inject({
        url: '/api/v1/plugin-resources/items?kind=system-app',
        headers: authorized
      });
    const native = await browseNative();
    expect(native.statusCode, native.body).toBe(200);
    expect(
      native
        .json()
        .map((row: { item: { name: string } }) => row.item.name)
        .sort()
    ).toEqual(
      ['日程', '会议', '会话与消息', '待办', '白板', '项目与代码', '成员与通讯录', '通知'].sort()
    );
    expect(native.json().map((r: { item: { name: string } }) => r.item.name)).toContain(
      '成员与通讯录'
    );
    const nativeIds = native.json().map((r: { item: { id: string } }) => r.item.id);
    const agenda = native
      .json()
      .find((row: { item: { name: string } }) => row.item.name === '日程');
    const planInput = {
      itemId: agenda.item.id,
      versionId: agenda.version.id,
      host: 'desktop',
      versionPolicy: 'fixed',
      configuration: []
    };
    const plansBefore = (
      await host.runtime.context.sqliteDatabase.query(
        'SELECT id FROM plugin_resource_install_plans'
      )
    ).rows;
    for (const payload of [
      { ...planInput, host: 'web' },
      { ...planInput, target: { kind: 'local-device', host: 'desktop', hostId: newEntityId() } }
    ]) {
      const refused = await host.app.inject({
        method: 'POST',
        url: '/api/v1/plugin-resources/plans',
        headers: authorized,
        payload
      });
      expect(refused.statusCode, refused.body).toBe(payload.host === 'web' ? 409 : 400);
      if (payload.host === 'web')
        expect(refused.json().error.code).toBe('app_store_product_managed');
    }
    expect(
      (
        await host.runtime.context.sqliteDatabase.query(
          'SELECT id FROM plugin_resource_install_plans'
        )
      ).rows
    ).toEqual(plansBefore);
    const planned = await host.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/plans',
      headers: authorized,
      payload: planInput
    });
    expect(planned.statusCode, planned.body).toBe(409);
    expect(planned.json().error.code).toBe('app_store_product_managed');

    expect(
      (
        await host.app.inject({
          url: '/api/v1/plugin-resources/installations',
          headers: authorized
        })
      ).json()
    ).toEqual([]);
    const agendaBundle = await hostPluginBinding(host, 'agenda');
    expect(
      host.pluginPlatform!.hostBundles!.ready(agendaBundle.installationId, agendaBundle.resourceId)
    ).toBe(true);
    expect(
      (
        await host.app.inject({
          method: 'POST',
          url: '/api/v1/plugin-resources/initialize',
          headers: authorized,
          payload: { ownerId: newEntityId() }
        })
      ).statusCode
    ).toBe(400);
    expect(
      (
        await host.app.inject({
          method: 'POST',
          url: '/api/v1/plugin-resources/initialize',
          headers: { ...authorized, origin: 'http://foreign.invalid' },
          payload: {}
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await host.app.inject({
          method: 'POST',
          url: '/api/v1/plugin-resources/initialize',
          headers: authorized,
          payload: {}
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await host.app.inject({
          url: path,
          headers: { ...authorized, origin: 'http://foreign.invalid' }
        })
      ).statusCode
    ).toBe(403);
    const created = await host.app.inject({
      method: 'POST',
      url: path,
      headers: authorized,
      payload: input
    });
    expect(created.statusCode, created.body).toBe(200);
    const item = created.json();
    expect(isEntityId(item.id)).toBe(true);
    expect(item.owner).toEqual({ kind: 'local-owner', id: (await host.owners.ensure()).ownerId });
    const rows = await host.runtime.context.sqliteDatabase.query(
      'SELECT id,owner_id FROM plugin_resource_items WHERE id=?',
      [item.id]
    );
    expect(rows.rows).toEqual([{ id: item.id, owner_id: item.owner.id }]);
    expect(
      host.runtime.composition.snapshot().find((entry) => entry.name === '@keeco/app-store')?.active
    ).toBe(true);
    for (const payload of [
      { ...input, owner: { kind: 'account', id: newEntityId() } },
      { ...input, ownerId: newEntityId() }
    ])
      expect(
        (await host.app.inject({ method: 'POST', url: path, headers: authorized, payload }))
          .statusCode
      ).toBe(400);
    expect(
      (await host.app.inject({ url: `${path}?ownerId=${newEntityId()}`, headers: authorized }))
        .statusCode
    ).toBe(400);
    expect(
      (await host.app.inject({ url: `${path}?enterpriseId=${newEntityId()}`, headers: authorized }))
        .statusCode
    ).toBe(403);
    const version = await host.app.inject({
      method: 'POST',
      url: `${path}/${item.id}/versions`,
      headers: authorized,
      payload: {
        label: '1',
        artifactDigest: `sha256:${'a'.repeat(64)}`,
        manifest: { schemaVersion: 1, hosts: ['desktop'], permissions: [], capabilities: [] }
      }
    });
    expect(version.statusCode, version.body).toBe(200);
    expect(
      (
        await host.app.inject({
          method: 'POST',
          url: `${path}/${item.id}/publish`,
          headers: authorized,
          payload: { versionId: version.json().id, expectedRevision: 0 }
        })
      ).statusCode
    ).toBe(403);
    await host.close();
    host = await startPersonalLocal(config, options);
    expect((await hostPluginBinding(host, 'agenda')).installationId).toBe(
      agendaBundle.installationId
    );
    expect((await browseNative()).json().map((r: { item: { id: string } }) => r.item.id)).toEqual(
      nativeIds
    );
    const read = await host.app.inject({ url: `${path}/${item.id}`, headers: authorized });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json().item).toEqual(item);
    const revoked = native.json()[0];
    await host.runtime.context.pluginResources.catalog.revokeVersion(
      revoked.item.owner,
      revoked.item.id,
      revoked.version.id,
      revoked.item.head.revision
    );
    await host.close();
    host = await startPersonalLocal(config, options);
    const remaining = await browseNative();
    expect(remaining.statusCode, remaining.body).toBe(200);
    expect(remaining.json()).toHaveLength(nativeIds.length - 1);
    expect(remaining.json().map((r: { item: { id: string } }) => r.item.id)).not.toContain(
      revoked.item.id
    );
    const reinitialized = await host.app.inject({
      method: 'POST',
      url: '/api/v1/plugin-resources/initialize',
      headers: authorized,
      payload: {}
    });
    expect(reinitialized.statusCode, reinitialized.body).toBe(200);
    expect(reinitialized.json().blocked).toHaveLength(1);
    expect(reinitialized.json().blocked[0].status).toBe('revoked');
    expect(
      (
        await host.runtime.context.pluginResources.catalog.getVersion(
          revoked.item.owner,
          revoked.item.id,
          revoked.version.id
        )
      )?.revokedAt
    ).not.toBeNull();
    await host.close();
    await host.close();
    host = undefined;
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 90_000);
