import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import type { PluginPlatformService } from '@keeco/plugin-platform';
import type { CordisNativeManagement } from '../apps/api/src/cordis-native-management.js';
import { registerPluginPlatformRoutes } from '../apps/api/src/plugin-platform.js';
it('keeps native version operations admin-only and requires an idempotency key on the new route', async () => {
  const app = Fastify();
  let admin = false;
  const actor = {
    tenantId: 'tenant',
    userId: 'user',
    get admin() {
      return admin;
    }
  };
  const versions = vi.fn(async () => ({ history: [] }));
  const changeVersion = vi.fn(async () => ({ controlVersion: 2 }));
  registerPluginPlatformRoutes(app, {
    service: {} as PluginPlatformService,
    resolveActor: () => actor,
    nativeManagement: { versions, changeVersion } as unknown as CordisNativeManagement
  });
  try {
    const url = '/api/v1/plugin-installations/installation/version';
    expect((await app.inject({ url: url + 's' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(403);
    expect(versions).not.toHaveBeenCalled();
    expect(changeVersion).not.toHaveBeenCalled();
    admin = true;
    expect((await app.inject({ url: url + 's' })).json()).toEqual({ history: [] });
    expect(versions).toHaveBeenCalledWith(actor, 'installation');
    expect(
      (await app.inject({ method: 'POST', url, payload: { action: 'upgrade' } })).statusCode
    ).toBe(400);
    expect(changeVersion).not.toHaveBeenCalled();
    const payload = { action: 'upgrade', targetPackageId: 'package', expectedControlVersion: 1 };
    const response = await app.inject({
      method: 'POST',
      url,
      headers: { 'idempotency-key': 'version-change' },
      payload
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(changeVersion).toHaveBeenCalledWith(actor, 'installation', payload, 'version-change');
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/plugin-market/native/version', payload }))
        .statusCode
    ).toBe(404);
  } finally {
    await app.close();
  }
});
