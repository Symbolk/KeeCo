import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import { SecretsBox } from '@keeco/secrets';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy
} from '@keeco/model-gateway';
import { registerModelCatalogRoutes } from '../apps/api/src/model-catalog.js';
import { newEntityId } from '@keeco/ids';

describe('model library default', () => {
  it('uses library policy for unset users, preserves personal choices and fails closed when the default becomes unavailable', async () => {
    const app = Fastify();
    const tenantId = newEntityId(),
      adminId = newEntityId(),
      memberId = newEntityId();
    const store = new InMemoryModelCatalogStore();
    const credentials = new ProviderCredentialResolver(
      new SecretsBox({ masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' })
    );
    const service = new ModelCatalogService(
      store,
      credentials,
      new ProviderProbe({ store, credentials }),
      new TenantScopeModelAccessPolicy(store)
    );
    let isAdmin = true;
    registerModelCatalogRoutes(app, {
      service,
      resolveActor: () => ({ tenantId, userId: isAdmin ? adminId : memberId, admin: isAdmin })
    });
    const post = (url: string, payload: unknown) =>
      app.inject({ method: 'POST', url, payload: payload as object });
    try {
      const provider = (
        await post('/api/v1/model-providers', {
          providerKey: 'library',
          name: 'Library',
          baseUrl: 'https://example.invalid/v1',
          apiKey: 'isolated-provider-secret'
        })
      ).json().data;
      const model = async (name: string, own = false) => {
        const response = await post('/api/v1/models' + (own ? '?scope=own' : ''), {
          providerId: provider.id,
          modelId: name,
          upstreamModelId: name,
          name: { zh: name }
        });
        expect(response.statusCode, response.body).toBe(201);
        const created = response.json().data;
        await post('/api/v1/model-grants', {
          modelCatalogId: created.id,
          scope: 'tenant',
          subjectId: tenantId
        });
        return created;
      };
      const kimi = await model('Kimi-K3');
      const flash = await model('DeepSeek-Flash');
      expect(
        (await post('/api/v1/models/catalog-default', { modelCatalogId: flash.id })).json()
      ).toEqual({ modelCatalogId: flash.id });
      isAdmin = false;
      expect((await app.inject('/api/self/v1/models/default')).json()).toMatchObject({
        defaultModelId: 'auto',
        effectiveModelId: flash.id
      });
      expect(
        (await post('/api/v1/models/catalog-default', { modelCatalogId: kimi.id })).statusCode
      ).toBe(403);
      await post('/api/self/v1/models/default', { defaultModelId: kimi.id });
      expect((await app.inject('/api/self/v1/models/default')).json()).toMatchObject({
        defaultModelId: kimi.id,
        effectiveModelId: kimi.id
      });
      await post('/api/self/v1/models/default', { defaultModelId: 'auto' });
      isAdmin = true;
      await post('/api/v1/models/update?id=' + flash.id, { status: 'disabled' });
      isAdmin = false;
      expect((await app.inject('/api/self/v1/models/default')).json()).toMatchObject({
        available: false,
        effectiveModelId: null
      });
      isAdmin = true;
      expect(
        (await post('/api/v1/models/catalog-default', { modelCatalogId: flash.id })).statusCode
      ).toBe(400);
      expect(
        (await post('/api/v1/models/catalog-default', { modelCatalogId: newEntityId() })).statusCode
      ).toBe(400);
    } finally {
      await app.close();
    }
  });
});
