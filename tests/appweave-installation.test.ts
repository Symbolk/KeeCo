import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { newEntityId } from '@keeco/ids';
import { toBundlePackageSupply } from '@keeco/imports';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { installGeneratedBundle } from '../apps/api/src/generated-bundle.js';
import { PluginBrowserHost } from '../apps/api/src/plugin-browser-host.js';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';
import { archivedSkillFiles } from './helpers/archived-appweave-skill.js';

describe('withdrawn native AppWeave', () => {
  it('offers MCP and keeps a previously generated business plugin runnable across restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'weave-install-'));
    const key = randomBytes(32);
    let generatedReads = 0;
    const site = createServer((req, res) => {
      if (req.url === '/info') {
        generatedReads++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ site: 'isolated' }));
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<title>Sample</title>');
      }
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const port = (site.address() as { port: number }).port;
    const origin = 'http://127.0.0.1:' + port;
    const config = configSchema.parse({
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      browserUse: {
        launchRoot: join(root, 'browser'),
        headless: true,
        devServices: [{ host: '127.0.0.1', port, label: 'Isolated site' }]
      },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_weave'
      },
      logging: { level: 'error' }
    });
    const options = {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'test-weave',
        state: async () => 'available' as const,
        current: async () => ({ keyId: 'test-weave', key }),
        historical: async () => null,
        close: async () => {}
      }
    };
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    try {
      host = await startPersonalLocal(config, options);
      const owner = (await host.owners.current())!;
      const actor = {
        tenantId: owner.tenantId,
        subjectId: owner.userId,
        subjectKind: 'user' as const
      };
      const api = async () => {
        const boot = await host!.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'test-weave' });
        const headers = {
          host: '127.0.0.1',
          origin: 'http://127.0.0.1',
          cookie: `isolated_weave=${boot.token}`
        };
        return {
          headers,
          request: async (url: string, payload?: object) =>
            host!.app.inject({
              url,
              headers,
              ...(payload ? { method: 'POST', payload } : { method: 'GET' })
            })
        };
      };
      const { headers, request } = await api();
      const { packages, builtins } = (await request('/api/v1/standard-plugins/packages')).json();
      expect(packages.some((row: { hostKey?: string }) => row.hostKey === 'appweave')).toBe(false);
      expect(
        builtins.filter((row: { packageKey: string }) => row.packageKey === 'appweave-mcp')
      ).toHaveLength(1);
      const sessionId = newEntityId();
      await host.runtime.context.personalLocalSessions.store.createSession({
        sessionId,
        tenantId: actor.tenantId,
        workspaceId: config.runtime.workspaceId,
        ownerType: 'human',
        ownerId: actor.subjectId,
        title: 'Restored business plugin',
        now: new Date()
      });
      const resource = await request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: origin + '/'
      });
      expect(resource.statusCode, resource.body).toBe(201);
      let resourceId = resource.json().resourceId;
      const supply = toBundlePackageSupply(await archivedSkillFiles(join(root, 'export'), origin));
      const db = host.runtime.context.sqliteDatabase;
      const service = host.pluginPlatform!.service;
      const browser = new PluginBrowserHost(
        db,
        () => service,
        async () => {
          throw Error('fixture cannot borrow pages');
        }
      );
      const generated = await installGeneratedBundle(service, browser, {
        actor,
        supply,
        origin,
        producer: 'appweave',
        receipt: supply.digest,
        assertCurrent: async () => {}
      });
      expect(generated).toMatchObject({ packageKey: 'appweave.sample-site', state: 'active' });
      async function invokeSample(client: Awaited<ReturnType<typeof api>>) {
        const items = (await client.request('/api/v1/session-plugins')).json().items;
        const selected = items.find(
          (entry: { packageKey: string }) => entry.packageKey === generated.packageKey
        )?.selection;
        expect(selected).toMatchObject({
          installationId: generated.installationId,
          operations: ['appweave.run.query']
        });
        return invokeNativePeerTool(
          { runtime: host!, headers: client.headers, sessionId, plugins: [selected] },
          'plugin.native-' + generated.installationId,
          { operation: 'appweave.run.query', arguments: { resourceId, input: {} } }
        );
      }
      async function assertInvocation(client: Awaited<ReturnType<typeof api>>) {
        if (process.platform === 'darwin') {
          expect(await invokeSample(client)).toMatchObject({
            complete: true,
            data: { site: 'isolated' }
          });
        } else {
          await expect(invokeSample(client)).rejects.toThrow('native_plugin_execution_failed');
          expect(generatedReads).toBe(0);
        }
      }
      await expect(invokeSample({ headers, request })).rejects.toThrow(/需要授权/);
      const installationPath = '/api/v1/standard-plugins/installations/' + generated.installationId;
      const revision = (await request(installationPath)).json().revision;
      const grant = await request(installationPath + '/access', {
        digest: revision.digest,
        capability: 'appweave.run.query',
        choices: [{}],
        allowed: true
      });
      expect(grant.statusCode, grant.body).toBe(200);
      await assertInvocation({ headers, request });
      await host.close();
      host = await startPersonalLocal(config, options);
      const restarted = await api();
      const oldPage = await restarted.request(`/api/v1/interactions/${resourceId}/state`);
      expect(oldPage.json()).toMatchObject({
        status: 'unavailable',
        hostRestarted: true,
        browserPage: { url: origin + '/', recovery: 'available' }
      });
      // Two windows selecting the same tab should recover one page at its saved URL.
      const restore = () =>
        restarted.request('/api/v1/interactions/resources', {
          kind: 'browser',
          sessionId,
          url: origin + '/stale',
          replacesResourceId: resourceId,
          restartOnly: true
        });
      const [first, second] = await Promise.all([restore(), restore()]);
      for (const result of [first, second]) {
        expect(result.statusCode, result.body).toBe(201);
        expect(result.json()).toMatchObject({
          resourceId: first.json().resourceId,
          url: origin + '/'
        });
      }
      expect(first.json().resourceId).not.toBe(resourceId);
      resourceId = first.json().resourceId;
      await assertInvocation(restarted);
    } finally {
      await host?.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }, 90000);
});
