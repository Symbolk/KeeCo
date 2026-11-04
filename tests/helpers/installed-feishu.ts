import { expect, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteConnectionCoreStore } from '@keeco/connections';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import type { startPersonalLocal } from '../../apps/api/src/local-entry.js';

/** Protocol fixture over the actual local root. No provider or model acceptance claim. */
export async function installFeishuTestSource(
  host: Awaited<ReturnType<typeof startPersonalLocal>>,
  cookieName: string,
  options: { grantedScopes?: string[] } = {}
) {
  const boot = await host.owners.bootstrap({
    ip: '127.0.0.1',
    userAgent: 'isolated-native-feishu'
  });
  const owner = (await host.owners.current())!;
  const headers = {
    host: '127.0.0.1',
    origin: 'http://127.0.0.1',
    cookie: `${cookieName}=${boot.token}`
  };
  const request = async (url: string, payload?: Record<string, unknown>) => {
    const response = await host.app.inject({
      url,
      headers,
      ...(payload ? { method: 'POST' as const, payload } : {})
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  const item = (await request('/api/v1/app-store/items?category=external-app')).find(
    (row: { item: { name: string } }) => row.item.name === '飞书'
  ).item;
  const detail = await request(`/api/v1/app-store/items/${item.id}`);
  const core = new SqliteConnectionCoreStore(host.runtime.context.sqliteDatabase);
  const app = await core.saveApp({
    providerId: 'feishu',
    appType: 'personal',
    clientType: 'confidential',
    clientId: 'cli_isolated_native',
    tenantId: owner.tenantId,
    owner: { kind: 'local-owner', id: owner.ownerId },
    redirectUris: []
  });
  const account = await core.upsertExternalAccount({
    providerId: 'feishu',
    providerAppId: app.appId,
    subject: 'ou_isolated_native',
    tenantKey: 'isolated-native',
    label: 'Isolated native user'
  });
  const connection = await core.insertConnection({
    connectionId: newEntityId(),
    providerId: 'feishu',
    providerAppId: app.appId,
    externalAccountId: account.id,
    tenantId: owner.tenantId,
    userId: owner.userId,
    authMethod: 'oauth-pkce',
    status: 'active',
    grantedScopes: options.grantedScopes ?? [
      'calendar:calendar:read',
      'calendar:calendar.event:read'
    ],
    enabledOperations: [],
    credentialRevision: 1,
    expiresAt: new Date(Date.now() + 300_000).toISOString()
  });
  const credentials = await SqliteCredentialStore.open(host.runtime.context.sqliteDatabase, () =>
    host.secrets!.box()
  );
  await credentials.modifyRecord(
    owner.tenantId,
    credentialKey('connection', connection.connectionId),
    () => ({ token: 'isolated-native-credential' })
  );
  const ref = await request(`/api/v1/app-store/items/${item.id}/credential-references`, {
    configurationKey: 'credential',
    externalAuthorizationId: connection.connectionId
  });
  const plan = await request('/api/v1/app-store/plans', {
    itemId: item.id,
    versionId: detail.version.id,
    host: 'desktop',
    versionPolicy: 'fixed',
    configuration: [
      {
        itemId: item.id,
        values: { credential: { secretRef: ref.secretRef }, calendarIds: ['native-calendar'] }
      }
    ]
  });
  const committed = await request(`/api/v1/app-store/plans/${plan.id}/commit`, {
    idempotencyKey: 'native-feishu'
  });
  await expect
    .poll(async () => {
      await host.runtime.context.appStore.feishuHost!.tick();
      return (await request(`/api/v1/app-store/installations/${committed.installation.id}`))
        .installation.realizationState;
    })
    .toBe('ready');
  const facts = await host.runtime.context.appStore.feishuHost!.resolve(
    { kind: 'local-owner', id: owner.ownerId },
    committed.installation.id
  );
  const send = vi.fn(async (request: Request) => {
    expect(request.url).toContain('/calendars/native-calendar/events/instance_view');
    expect(request.headers.get('authorization')).toBe('Bearer isolated-native-credential');
    return Response.json({
      code: 0,
      data: {
        items: [
          {
            event_id: 'native-external-event',
            summary: 'Native source event',
            status: 'confirmed',
            start_time: { timestamp: String(Date.parse('2026-12-01T02:00:00Z') / 1000) },
            end_time: { timestamp: String(Date.parse('2026-12-01T03:00:00Z') / 1000) }
          }
        ]
      }
    });
  });
  const transport = host.runtime.context.connections.registry.providerOf('feishu')!.transport!;
  const stub = vi.spyOn(transport, 'prepare').mockResolvedValue({ send });
  return {
    send,
    restore: () => stub.mockRestore(),
    connection,
    pin: {
      installationId: facts.installation.id,
      revisionId: facts.revision.id,
      itemId: item.id as string,
      versionId: facts.plan.versionId,
      artifactDigest: facts.plan.graph[0]!.artifactDigest
    }
  };
}
