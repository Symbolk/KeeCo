import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';
it('does not expose old store routes in the real web composition', async () => {
  const world = await cloudCredentialWorld();
  try {
    const registered = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'store-retirement@example.test', password: 'isolated-store-removal-123' }
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const headers = { cookie: world.cookieOf(registered), origin: 'http://localhost' };
    for (const url of [
      '/api/v1/standard-plugins/package-archive',
      '/api/v1/app-store/items',
      '/api/v1/app-store/installations',
      '/api/v1/plugin-market/catalog',
      '/api/v1/plugin-market/offers',
      '/api/v1/plugin-market/installations',
      '/api/self/v1/plugin/configurations',
      '/api/v1/agents/candidates/plugin-resolutions/from-market',
      '/api/v1/workflows/candidates/plugin-resolutions/from-market'
    ]) {
      for (const method of ['GET', 'POST'] as const) {
        const response = await world.app.inject({
          method,
          url,
          headers,
          ...(method === 'POST' ? { payload: {} } : {})
        });
        expect(response.statusCode, `${method} ${url}: ${response.body}`).toBe(404);
      }
    }
    const store = await world.app.inject({ url: '/api/v1/plugin-resources/items', headers });
    expect(store.statusCode, store.body).toBe(200);
  } finally {
    await world.close();
  }
}, 60_000);
