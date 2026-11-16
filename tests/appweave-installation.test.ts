import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import { readHostBundle } from '@keeco/plugins/composition';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { configSchema } from '@keeco/config';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { applicationDomains } from '@keeco/execution-plane';
import { invokeNativePeerTool } from './helpers/native-peer-tool.js';
import { hostPluginBinding } from './helpers/host-plugin.js';

// The migration starts from an already collected skill on disk. No upstream generator or model is mocked.
async function stageCollectedSkill(evidenceDirectory: string, origin: string) {
  const { openState } = await import(
    new URL('../packages/plugins/bundles/appweave/engine/state.mjs', import.meta.url).href
  );
  const store = await openState(evidenceDirectory);
  try {
    const task = store.create('skills', 'sample-site-task');
    const skillId = 'sample-site';
    const source = join(store.directory(task.id), 'workspace/outputs/05-skills', skillId);
    await mkdir(join(source, 'src'), { recursive: true });
    await writeFile(
      join(source, 'skill.json'),
      JSON.stringify({
        id: skillId,
        version: '1.0.0',
        site: { name: 'Sample site', baseUrl: origin },
        operations: [{ id: 'query', effect: 'read', inputSchema: { type: 'object' } }]
      })
    );
    await writeFile(join(source, 'SKILL.md'), 'Read sample site.');
    await writeFile(
      join(source, 'src/index.ts'),
      `export const operations = {query: async (_, ctx) => ({
      runId:ctx.runId,operationId:'query',status:'success',complete:true,data: await (await fetch(ctx.site.baseUrl + '/info')).json()
    })};`
    );
    store.update(task.id, 'done', { skills: [skillId], summary: 'Sample collected output.' });
    return { taskId: task.id, skillId };
  } finally {
    store.close();
  }
}

describe('shipped AppWeave lifecycle', () => {
  it('exposes one selectable desktop Bundle, fences stopped sessions and retains intent across restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'weave-install-'));
    const key = randomBytes(32);
    const site = createServer((req, res) => {
      if (req.url === '/info') {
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
    const upstreamRoot = join(root, 'upstream');
    await mkdir(upstreamRoot);
    await writeFile(join(upstreamRoot, 'LICENSE'), 'Isolated test source.');
    const producer = await readHostBundle('appweave');
    const lock = producer.supply.files.find((file) => file.path === 'upstream.lock.json')!;
    const { sealUpstream } = await import(
      new URL('../packages/plugins/bundles/appweave/toolchain.mjs', import.meta.url).href
    );
    const upstreamSeal = await sealUpstream(
      upstreamRoot,
      JSON.parse(new TextDecoder().decode(lock.content)).commit
    );
    const options = {
      appweaveToolchain: { upstreamRoot, upstreamSeal },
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
      const packages = (await request('/api/v1/standard-plugins/packages')).json().packages;
      expect(
        packages.filter((row: { hostKey?: string }) => row.hostKey === 'appweave')
      ).toMatchObject([{ name: { 'zh-CN': '灵玑•织语' } }]);
      const binding = await hostPluginBinding(host, 'appweave');
      const find = async () =>
        (await request('/api/v1/session-plugins'))
          .json()
          .items.find((row: { packageKey: string }) => row.packageKey === 'appweave');
      const selection = (await find()).selection;
      expect(selection.operations.sort()).toEqual([...applicationDomains.appweave].sort());
      const compose = () =>
        request('/api/v1/session-plugins/compose', {
          plugins: [{ ...selection, operations: ['appweave.database.import'] }]
        });
      expect((await compose()).statusCode).toBe(200);
      let sessionId = '';
      expect(
        await invokeNativePeerTool(
          {
            runtime: host,
            headers,
            installationId: binding.installationId,
            plugins: [{ ...selection, operations: ['appweave.tasks.list'] }]
          },
          'appweave.tasks.list',
          {},
          (_, id) => {
            sessionId = id;
          }
        )
      ).toMatchObject({ result: [] });
      const resource = await request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: origin + '/'
      });
      expect(resource.statusCode, resource.body).toBe(201);
      let resourceId = resource.json().resourceId;
      const collected = await stageCollectedSkill(
        join(host.layout.root, 'application-engine-evidence', binding.installationId),
        origin
      );
      const installed = (await invokeNativePeerTool(
        {
          runtime: host,
          headers,
          installationId: binding.installationId,
          sessionId,
          plugins: [{ ...selection, operations: ['appweave.skills.install'] }]
        },
        'appweave.skills.install',
        collected
      )) as { result: { installationId: string; packageKey: string; state: string } };
      expect(installed).toMatchObject({
        result: {
          packageKey: 'appweave.sample-site',
          state: 'active',
          operations: ['appweave.run.query']
        }
      });
      const generated = installed.result;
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
      expect(await invokeSample({ headers, request })).toMatchObject({
        complete: true,
        data: { site: 'isolated' }
      });
      const lifetime = host.runtime.context.appweave.signal;
      const permissions = (
        await request(`/api/v1/plugins/installations/${binding.installationId}/permissions`)
      ).json();
      expect(permissions.capabilities.map((row: { id: string }) => row.id).sort()).toEqual(
        [...applicationDomains.appweave].sort()
      );
      await host.pluginPlatform!.service.disable(
        actor,
        binding.installationId,
        binding.controlVersion
      );
      expect(lifetime.aborted).toBe(true);
      expect((await compose()).statusCode).toBe(422);
      await host.close();
      host = await startPersonalLocal(config, options);
      // A browser tab is a new resource after restart. Open it again in the original session.
      const restarted = await api();
      const liveResource = await restarted.request('/api/v1/interactions/resources', {
        kind: 'browser',
        sessionId,
        url: origin + '/'
      });
      expect(liveResource.statusCode, liveResource.body).toBe(201);
      resourceId = liveResource.json().resourceId;
      expect(await invokeSample(restarted)).toMatchObject({
        complete: true,
        data: { site: 'isolated' }
      });
      const stopped = await host.pluginPlatform!.service.inspect(actor, binding.installationId);
      expect(stopped.installation.desiredState).toBe('disabled');
      await host.pluginPlatform!.service.enable(
        actor,
        binding.installationId,
        stopped.installation.controlVersion
      );
      const next = await hostPluginBinding(host, 'appweave');
      expect(next.installationId).toBe(binding.installationId);
      expect(next.resourceId).not.toBe(binding.resourceId);
      expect(host.runtime.context.appweave.signal.aborted).toBe(false);
    } finally {
      await host?.close();
      await new Promise<void>((resolve) => site.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }, 90000);
});
