import Fastify from 'fastify';
import type { TenantStore } from '../apps/api/src/storage/tenant-store.js';
import { describe, expect, it, vi } from 'vitest';
import { registerTenantRoutes } from '../apps/api/src/tenants.js';

describe('platform enterprise authority', () => {
  it.each(['', 'enterprise'])(
    'does not query enterprise data without platform authorization (%s)',
    async (tenantId) => {
      const app = Fastify();
      const query = vi.fn();
      const authorizePlatform = vi.fn(async () => false);
      registerTenantRoutes(app, {
        store: { list: query } as unknown as TenantStore,
        resolveActor: () => ({ tenantId, userId: 'member' }),
        authorize: async () => true,
        authorizePlatform
      });
      try {
        for (const method of ['GET', 'POST'] as const) {
          const result = await app.inject({ method, url: '/api/center/v1/tenants' });
          expect(result.statusCode).toBe(403);
        }
        expect(query).not.toHaveBeenCalled();
        if (tenantId) expect(authorizePlatform).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    }
  );

  it('uses the platform permission and returns the authoritative member count', async () => {
    const app = Fastify();
    const authorizePlatform = vi.fn(async () => true);
    registerTenantRoutes(app, {
      store: {
        list: async () => [
          {
            id: 'enterprise',
            name: 'Enterprise',
            member_count: '3',
            created_at: new Date(),
            updated_at: new Date()
          }
        ]
      } as unknown as TenantStore,
      resolveActor: () => ({ tenantId: '', userId: 'platform-member' }),
      authorize: async () => false,
      authorizePlatform
    });
    try {
      const result = await app.inject({ url: '/api/center/v1/tenants' });
      expect(result.statusCode).toBe(200);
      expect(result.json().data[0].memberCount).toBe(3);
      expect(authorizePlatform).toHaveBeenCalledWith(
        { tenantId: '', userId: 'platform-member' },
        'tenant.manage'
      );
    } finally {
      await app.close();
    }
  });
});
