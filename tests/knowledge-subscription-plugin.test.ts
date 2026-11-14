import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      host = await startPersonalLocal(
        configSchema.parse({
          personal: { dataRoot: join(root, 'data') },
          artifacts: { directory: join(root, 'attachments') },
          identity: { mode: 'local-default', localOrigin: origin, cookieName: 'knowledge_test' },
          knowledgeSubscription: {
            networkHosts: ['example.org'],
            configuration: video ? { videoRoot: join(root, 'video') } : {}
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
      expect(
        (await compose({ ...item.selection, operations: ['knowledge.unconfigured'] })).statusCode
      ).toBe(422);
    } finally {
      await host?.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
