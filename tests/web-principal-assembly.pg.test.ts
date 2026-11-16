import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'assembles account authority without artifact storage and preserves the authenticated owner',
  async () => {
    const world = await cloudCredentialWorld({ artifacts: false });
    try {
      const registration = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'principal@example.test', password: 'isolated-password-123' }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const cookie = world.cookieOf(registration);
      const payload = {
        providerKey: 'principal-fixture',
        name: 'Principal assembly fixture',
        baseUrl: 'https://provider.example.test/v1',
        apiKey: 'isolated-fixture-secret'
      };
      const denied = await world.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        payload
      });
      expect(denied.statusCode).toBe(401);
      const created = await world.app.inject({
        method: 'POST',
        url: '/api/v1/model-providers?scope=own',
        headers: { cookie },
        payload
      });
      expect(created.statusCode, created.body).toBe(201);
      const own = await world.app.inject({
        url: '/api/v1/model-providers?scope=own',
        headers: { cookie }
      });
      expect(own.statusCode, own.body).toBe(200);
      expect(own.body).toContain(created.json().data.id);
      const other = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'other-principal@example.test', password: 'isolated-password-456' }
      });
      expect(other.statusCode, other.body).toBe(201);
      const foreign = await world.app.inject({
        url: '/api/v1/model-providers?scope=own',
        headers: { cookie: world.cookieOf(other) }
      });
      expect(foreign.statusCode, foreign.body).toBe(200);
      expect(foreign.body).not.toContain(created.json().data.id);
      expect(foreign.body).not.toContain('isolated-fixture-secret');
    } finally {
      await world.close();
    }
  }
);
