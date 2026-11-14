import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { SqliteConnectionCoreStore } from '@keeco/connections';
import { credentialKey } from '@keeco/credentials';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { hostPluginBinding } from './helpers/host-plugin.js';

it(
  'matches user and application scopes only within one Feishu tenant, and drops expired or revoked grants',
  { timeout: 90000 },
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'feishu-permissions-'));
    const key = randomBytes(32);
    const host = await startPersonalLocal(
      configSchema.parse({
        identity: {
          mode: 'local-default',
          localOrigin: 'http://127.0.0.1',
          cookieName: 'isolated_permissions'
        },
        personal: { dataRoot: join(root, 'data') },
        artifacts: { directory: join(root, 'attachments') },
        logging: { level: 'silent' }
      }),
      {
        admissionRuns: true,
        userTerminalHome: join(root, 'home'),
        hostKey: {
          id: 'isolated',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {}
        }
      }
    );
    try {
      const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      const { ownerId, tenantId, userId } = (await host.owners.current())!;
      const installation = await hostPluginBinding(host, 'feishu');
      const base = `/api/v1/standard-plugins/installations/${installation.installationId}/feishu-permissions`;
      const get = (query = '') =>
        host.app.inject({
          url: base + query,
          headers: {
            host: '127.0.0.1',
            origin: 'http://127.0.0.1',
            cookie: 'isolated_permissions=' + boot.token
          }
        });
      const core = new SqliteConnectionCoreStore(host.runtime.context.sqliteDatabase);
      const app = await core.saveApp({
        providerId: 'feishu',
        appType: 'personal',
        clientType: 'confidential',
        clientId: 'cli_local_scope',
        tenantId,
        owner: { kind: 'local-owner', id: ownerId },
        redirectUris: []
      });
      const save = async (kind: 'user' | 'app', tenantKey: string) => {
        const subject = kind === 'app' ? 'app:' + app.clientId : 'ou_test_' + tenantKey;
        const external = await core.upsertExternalAccount({
          providerId: 'feishu',
          providerAppId: app.appId,
          subject,
          tenantKey,
          label: kind
        });
        const row = await core.insertConnection({
          connectionId: newEntityId(),
          tenantId,
          userId,
          providerId: 'feishu',
          providerAppId: app.appId,
          externalAccountId: external.id,
          authMethod: kind === 'app' ? 'client-credentials' : 'oauth-pkce',
          grantedScopes: kind === 'app' ? ['tenant:tenant:readonly'] : ['docx:document'],
          enabledOperations: [],
          status: 'active',
          credentialRevision: 1,
          expiresAt: new Date(Date.now() + 300000).toISOString()
        });
        await host.runtime.context.credentials.modifyRecord(
          tenantId,
          credentialKey('connection', row.connectionId),
          () => ({
            token: 'fixture-' + kind,
            subject,
            tenant: tenantKey,
            identity: { kind, clientId: app.clientId, tenantKey }
          })
        );
        return row;
      };
      const user = await save('user', 'tenant-a');
      const otherUser = await save('user', 'tenant-b');
      const url = '?identity=' + user.connectionId;
      expect((await get(url)).json()).toMatchObject({
        account: { status: 'active', scopes: ['docx:document'] },
        platform: { status: 'unconnected' }
      });
      const appConnection = await save('app', 'tenant-a');
      expect((await get('?identity=' + otherUser.connectionId)).json().platform).toMatchObject({
        status: 'unconnected'
      });
      const send = vi.fn(async (request: Request) => {
        expect(request.url).toBe('https://open.feishu.cn/open-apis/application/v6/scopes');
        expect(request.headers.get('authorization')).toBe('Bearer fixture-app');
        return Response.json({
          code: 0,
          data: {
            scopes: [
              { scope_name: 'extra:unmapped', grant_status: 1 },
              { scope_name: 'task:task:read', grant_status: 2 }
            ]
          }
        });
      });
      const prepare = vi
        .spyOn(
          host.runtime.context.connections.registry.providerOf('feishu')!.transport!,
          'prepare'
        )
        .mockResolvedValue({ send });
      try {
        const report = await get(url);
        expect(report.statusCode, report.body).toBe(200);
        expect(report.json()).toMatchObject({
          selectedId: user.connectionId,
          account: { status: 'active', scopes: ['docx:document'] },
          platform: {
            status: 'verified',
            scopes: [
              { scopeName: 'extra:unmapped', grantStatus: 1 },
              { scopeName: 'task:task:read', grantStatus: 2 }
            ]
          },
          features: expect.arrayContaining([
            expect.objectContaining({
              id: 'feishu-approvals/read-instance',
              userAuthorization: false
            })
          ])
        });
        expect(report.body).not.toContain('fixture-app');
        await core.updateConnection(user.connectionId, { expiresAt: new Date(0).toISOString() });
        expect((await get(url)).json().account).toMatchObject({ status: 'expired', scopes: [] });
        await core.updateConnection(appConnection.connectionId, { status: 'revoked' });
        expect((await get(url)).json().platform.status).toBe('unconnected');
        expect((await get('?identity=' + newEntityId())).statusCode).toBe(404);
        expect(send).toHaveBeenCalledTimes(2);
      } finally {
        prepare.mockRestore();
      }
    } finally {
      await host.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
