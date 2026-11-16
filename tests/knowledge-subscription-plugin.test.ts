import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isEntityId, newEntityId } from '@keeco/ids';
import { knowledgeBriefArguments } from '../apps/api/src/knowledge-subscription.js';
import { configSchema } from '@keeco/config';
import { expect, it } from 'vitest';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it.each([false, true])(
  'projects only configured knowledge operations into a personal session (video=%s)',
  async (video) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-knowledge-plugin-'));
    const origin = 'http://127.0.0.1';
    const key = randomBytes(32);
    let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
    try {
      const sourceFile = join(root, 'sources.json');
      const sources = JSON.stringify([
        { name: '科技日报', listing: 'https://example.org/news' },
        { name: '其他新闻', listing: 'https://example.org/other' },
        { name: '未授权来源', listing: 'https://other.example.net/news' }
      ]);
      await writeFile(sourceFile, sources);
      host = await startPersonalLocal(
        configSchema.parse({
          personal: { dataRoot: join(root, 'data') },
          artifacts: { directory: join(root, 'attachments') },
          identity: { mode: 'local-default', localOrigin: origin, cookieName: 'knowledge_test' },
          knowledgeSubscription: {
            networkHosts: ['example.org'],
            configuration: {
              sourcesPath: sourceFile,
              sourcesSha256: createHash('sha256').update(sources).digest('hex'),
              ...(video ? { videoRoot: join(root, 'video') } : {})
            }
          },
          logging: { level: 'silent' }
        }),
        {
          admissionRuns: true,
          userTerminalHome: join(root, 'home'),
          hostKey: {
            id: 'test',
            state: async () => 'available',
            current: async () => ({ keyId: 'test', key }),
            historical: async () => null,
            close: async () => {}
          }
        }
      );
      const login = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'knowledge-test' });
      const headers = { host: '127.0.0.1', origin, cookie: 'knowledge_test=' + login.token };
      const catalog = await host.app.inject({ url: '/api/v1/session-plugins', headers });
      expect(catalog.statusCode).toBe(200);
      const item = catalog
        .json()
        .items.find((row: { packageKey: string }) => row.packageKey === 'knowledge-subscription');
      const operations = ['knowledge.brief', ...(video ? ['knowledge.video'] : [])];
      expect(item?.selection).toMatchObject({
        cordis: { sourceNamespace: 'bundled', packageKey: 'knowledge-subscription' },
        operations
      });
      const compose = (selection: unknown) =>
        host!.app.inject({
          method: 'POST',
          url: '/api/v1/session-plugins/compose',
          headers,
          payload: { plugins: [selection] }
        });
      expect((await compose(item.selection)).statusCode).toBe(200);
      if (!video) {
        const url = '/api/v1/knowledge-subscription/plans';
        const body = { name: '工程周报', sources: ['科技日报'], focus: '部署成本' };
        const save = (payload: unknown, path = url) =>
          host!.app.inject({
            method: 'POST',
            url: path,
            headers,
            payload: payload as Record<string, unknown>
          });
        expect(
          (await host.app.inject({ url, headers: { host: headers.host, origin } })).statusCode
        ).toBe(401);
        const initial = await host.app.inject({ url, headers });
        expect(initial.json()).toEqual({ sources: ['科技日报', '其他新闻'], plans: [] });
        expect((await save({ ...body, sources: ['未授权来源'] })).statusCode).toBe(409);
        const saved = await save(body);
        expect(saved.statusCode).toBe(200);
        const plan = saved.json();
        expect(isEntityId(plan.id)).toBe(true);
        expect((await host.app.inject({ url, headers })).json().plans).toEqual([plan]);
        const choice = { ...item.selection, config: { planId: plan.id } };
        expect((await compose({ ...choice, config: { planId: newEntityId() } })).statusCode).toBe(
          422
        );
        expect((await compose({ ...choice, config: { plan } })).statusCode).toBe(422);
        const sealed = await compose(choice);
        expect(sealed.statusCode).toBe(200);
        const config = sealed.json().entries[0].config;
        expect(config).toEqual({ plan });
        const edited = { ...body, sources: ['其他新闻'], focus: '推理性能', version: plan.version };
        const update = url + '/' + plan.id + '/update';
        expect((await save(edited, update)).json()).toMatchObject({
          id: plan.id,
          version: 2,
          focus: '推理性能'
        });
        expect((await save(edited, update)).statusCode).toBe(409);
        expect((await compose(choice)).json().entries[0].config.plan.sources).toEqual(['其他新闻']);
        expect(
          knowledgeBriefArguments({ request: '本周新闻', sources: ['其他新闻'] }, [
            { selection: choice, entry: { config } }
          ])
        ).toEqual({
          request: '本周新闻\n\n订阅方案关注点：部署成本',
          sources: ['科技日报']
        });
      }
      expect(
        (await compose({ ...item.selection, operations: ['knowledge.unconfigured'] })).statusCode
      ).toBe(422);
    } finally {
      await host?.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
