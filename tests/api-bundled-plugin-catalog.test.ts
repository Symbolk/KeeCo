import Fastify from 'fastify';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import type { ChannelCredentialsReader, ChannelCredentialsView } from '@keeco/channels';
import { apiProfile, platformProfile } from '../packages/plugins/src/composition/profiles/index.js';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import { unavailableBundledChannels } from '../apps/api/src/bundled-plugin-readiness.js';
import { registerPluginMarketCatalog } from '../apps/api/src/plugin-market-catalog.js';

describe('bundled plugin market routes', () => {
  it('pages process capabilities without duplicating entries and resolves exact detail', async () => {
    const app = Fastify();
    const pool = { query: async () => ({ rows: [] }) } as unknown as Pool;
    const rows = [...platformProfile, ...apiProfile].map((entry) => ({
      id: entry.id,
      name: entry.name,
      active: entry.id === 'keeco-office'
    }));
    registerPluginMarketCatalog(app, {
      pool,
      authorize: async () => true,
      resolveActor: () => ({ tenantId: 'tenant', userId: 'user' }),
      bundled: async () => bundledPluginCatalog(rows)
    });
    try {
      const keys: string[] = [];
      let cursor: string | undefined;
      for (let page = 0; page <= Math.ceil(bundledPluginCatalog(rows).length / 3); page += 1) {
        const url = `/api/v1/plugin-market/catalog?pageSize=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const response = await app.inject({ url });
        expect(response.statusCode).toBe(200);
        const body = response.json<{
          items: { product: { packageKey: string } }[];
          nextCursor?: string;
        }>();
        expect(body.items.length).toBeLessThanOrEqual(3);
        keys.push(...body.items.map((item) => item.product.packageKey));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      expect(keys).toHaveLength(bundledPluginCatalog(rows).length);
      expect(cursor).toBeUndefined();
      expect(new Set(keys).size).toBe(keys.length);
      const detail = await app.inject({
        url: '/api/v1/plugin-market/catalog/entry?sourceNamespace=bundled&packageKey=office'
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().document.context.health).toBe('available');
    } finally {
      await app.close();
    }
  });

  it('reports a loaded channel unavailable until its tenant credentials are usable', async () => {
    const app = Fastify();
    const pool = { query: async () => ({ rows: [] }) } as unknown as Pool;
    let credentials: ChannelCredentialsView = {
      tenantId: 'other-tenant',
      provider: 'feishu',
      appId: '',
      appSecret: '',
      verificationToken: 'verification',
      botOpenId: '',
      encryptKey: '',
      groupMentions: false,
      timestampWindowSec: 0,
      agentId: 0
    };
    const reader: ChannelCredentialsReader = {
      resolve: async (provider) => (provider === 'feishu' ? credentials : null)
    };
    registerPluginMarketCatalog(app, {
      pool,
      authorize: async () => true,
      resolveActor: () => ({ tenantId: 'tenant', userId: 'user' }),
      bundled: async (actor) =>
        bundledPluginCatalog(
          [{ id: 'keeco-channel-feishu', name: '@keeco/channels/feishu', active: true }],
          await unavailableBundledChannels(reader, actor.tenantId)
        )
    });
    const detail = async () =>
      (
        await app.inject({
          url: '/api/v1/plugin-market/catalog/entry?sourceNamespace=bundled&packageKey=feishu-channel'
        })
      ).json<{
        document: { context: { installation: string; health: string } };
      }>().document.context;
    try {
      expect(await detail()).toEqual({
        kind: 'enterprise',
        installation: 'installed',
        health: 'unavailable'
      });
      credentials = { ...credentials, tenantId: 'tenant' };
      expect(await detail()).toMatchObject({ installation: 'installed', health: 'available' });
      credentials = { ...credentials, verificationToken: '' };
      expect(await detail()).toMatchObject({ installation: 'installed', health: 'unavailable' });
    } finally {
      await app.close();
    }
  });
});
