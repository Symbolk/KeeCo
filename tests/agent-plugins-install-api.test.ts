import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { PLUGIN_SCHEMA } from '@keeco/imports';
import { StandardPluginError, type StandardPluginService } from '@keeco/plugin-platform';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
const path = '/api/v1/standard-plugins/imports';
const payload = {
  idempotencyKey: 'api-delivery',
  files: [
    {
      path: 'plugin.json',
      contentBase64: Buffer.from(
        JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'api-plugin', version: 'autumn' })
      ).toString('base64')
    }
  ]
};
const actor = {
  tenantId: 'trusted-tenant',
  subjectId: 'authenticated-user',
  subjectKind: 'user' as const
};
function stub(durability = 'postgres') {
  const calls = {
    durability,
    importPackage: vi.fn(async () => ({ packageId: 'durable-id' })),
    install: vi.fn(async () => ({ id: 'installed' })),
    inspect: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    upgrade: vi.fn(),
    revoke: vi.fn(),
    recover: vi.fn()
  };
  return { calls, service: calls as unknown as StandardPluginService };
}
describe('standard plugin thin API contract (persistence proven separately)', () => {
  it('refuses memory and unauthenticated contexts without persistence calls', async () => {
    for (const mode of ['memory', 'anonymous']) {
      const app = Fastify();
      const { calls, service } = stub(mode === 'memory' ? 'memory' : 'postgres');
      registerStandardPluginRoutes(app, {
        service,
        resolveActor: () => (mode === 'anonymous' ? null : actor)
      });
      try {
        const result = await app.inject({ method: 'POST', url: path, payload });
        expect(result.statusCode).toBe(mode === 'memory' ? 503 : 401);
        expect(calls.importPackage).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    }
  });
  it('accepts only canonical bytes and trusted actor, preserving nonSemVer without body authority', async () => {
    const app = Fastify();
    const { calls, service } = stub();
    registerStandardPluginRoutes(app, { service, resolveActor: () => actor });
    try {
      for (const extra of [
        { tenantId: 'attacker' },
        { actor: { subjectId: 'admin' } },
        { trust: 'trusted' },
        { permissions: ['*'] },
        { root: '/tmp/untrusted' }
      ])
        expect(
          (await app.inject({ method: 'POST', url: path, payload: { ...payload, ...extra } }))
            .statusCode
        ).toBe(400);
      const result = await app.inject({ method: 'POST', url: path, payload });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({
        revision: { packageId: 'durable-id' },
        executable: false
      });
      expect(calls.importPackage.mock.calls[0]).toMatchObject([
        actor,
        {
          packageKey: 'api-plugin',
          originalVersion: 'autumn',
          files: [{ path: 'plugin.json', content: expect.any(Uint8Array) }]
        },
        'api-delivery',
        null
      ]);
      const malformed = {
        ...payload,
        files: [{ ...payload.files[0], contentBase64: 'garbage%%%' }]
      };
      expect((await app.inject({ method: 'POST', url: path, payload: malformed })).statusCode).toBe(
        400
      );
    } finally {
      await app.close();
    }
  });
  it('requires explicit upgrade target and delegates CAS/revocation with trusted actor', async () => {
    const app = Fastify();
    const { calls, service } = stub();
    registerStandardPluginRoutes(app, { service, resolveActor: () => actor });
    try {
      const base = '/api/v1/standard-plugins/installations/id';
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `${base}/upgrade`,
            payload: { expectedControlVersion: 4 }
          })
        ).statusCode
      ).toBe(400);
      await app.inject({
        method: 'POST',
        url: `${base}/upgrade`,
        payload: { expectedControlVersion: 4, targetPackageId: 'specific' }
      });
      expect(calls.upgrade).toHaveBeenCalledWith(actor, 'id', 4, 'specific');
      calls.revoke.mockRejectedValueOnce(new StandardPluginError('cas_conflict', 'stale'));
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `${base}/revoke`,
            payload: { expectedControlVersion: 3, reason: 'review' }
          })
        ).statusCode
      ).toBe(409);
      expect(calls.revoke).toHaveBeenCalledWith(actor, 'id', 3, 'review');
    } finally {
      await app.close();
    }
  });
});
