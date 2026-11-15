import { PgModelGraphStore } from '../apps/api/src/storage/model-graph-store-pg.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { it, expect } from 'vitest';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool, migrate } from '@keeco/storage';
import { SecretsBox } from '@keeco/secrets';
import {
  PgModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy
} from '@keeco/model-gateway';
import { registerModelCatalogRoutes } from '../apps/api/src/model-catalog.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'attributes old protocol graphs to exact models and enforces catalog and use scopes',
  async () => {
    const base = await loadConfig('.local/test-database.yaml');
    if (!base.database) throw new Error('Independent test database required');
    const schema = 'model_graph_' + randomBytes(8).toString('hex');
    const pool = createPool(boundedTestDatabase(base.database, schema), () => {});
    const app = Fastify();
    const tenant = newEntityId(),
      otherTenant = newEntityId(),
      user = newEntityId();
    try {
      await migrate(pool, resolve('migrations'), schema, { throughVersion: '0387' });
      const store = new PgModelCatalogStore(pool);
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ masterKey: randomBytes(32).toString('base64') })
      );
      const service = new ModelCatalogService(
        store,
        credentials,
        new ProviderProbe({ store, credentials }),
        new TenantScopeModelAccessPolicy(store)
      );
      let actor = { tenantId: tenant, userId: user, admin: true };
      registerModelCatalogRoutes(app, {
        graphs: new PgModelGraphStore(pool),
        service,
        resolveActor: () => actor
      });
      const create = async (scope: 'platform' | 'own', name: string) => {
        const provider = await service.createProvider(
          { ...actor, managementScope: scope },
          { providerKey: name, name, baseUrl: 'https://example.invalid', apiKey: null }
        );
        return (
          await service.createModel(
            { ...actor, managementScope: scope },
            { modelId: name, upstreamModelId: name, name, providerId: provider.id }
          )
        ).id;
      };
      const first = await create('platform', 'first'),
        second = await create('platform', 'second'),
        personal = await create('own', 'personal');
      actor = { ...actor, tenantId: otherTenant };
      const foreign = await create('platform', 'foreign');
      const graph = (id: string, strategy = 'native') => ({
        modelId: id,
        protocols: ['openai.chat'],
        edges: [{ ingressProtocol: 'openai.chat', upstreamProtocol: 'openai.chat', strategy }]
      });
      await pool.query(
        'INSERT INTO protocol_route_graphs(tenant_id,graph) VALUES ($1,$2),($3,$4),($5,$6)',
        [tenant, graph(first), otherTenant, graph(first), newEntityId(), { nodes: [], edges: [] }]
      );
      await migrate(pool, resolve('migrations'), schema);
      expect(
        (await pool.query('SELECT id FROM models WHERE protocol_route_graph IS NOT NULL')).rows
      ).toEqual([{ id: first }]);
      expect((await pool.query('SELECT count(*) FROM protocol_route_graphs')).rows[0].count).toBe(
        '3'
      );
      const path = '/api/v1/models/protocol-route-graph';
      const get = (id: string) => app.inject({ method: 'GET', url: path + '?id=' + id });
      const put = (id: string, body = graph(id)) =>
        app.inject({ method: 'POST', url: path + '/upsert?id=' + id, payload: body });
      actor = { ...actor, tenantId: tenant };
      expect((await get(first)).json()).toEqual(graph(first));
      expect((await put(second, graph(second, 'reject'))).statusCode).toBe(200);
      expect((await get(second)).json()).toMatchObject({
        ...graph(second, 'reject'),
        routing: { version: 1, maxAttempts: 1 }
      });
      expect(
        (
          await pool.query(
            "SELECT actor_user_id,action FROM identity_audit_log WHERE resource_id=$1 AND action='model.routing.update'",
            [second]
          )
        ).rows
      ).toEqual([{ actor_user_id: user, action: 'model.routing.update' }]);
      expect((await get(first)).json()).toEqual(graph(first));
      expect((await put(first, graph(second))).statusCode).toBe(400);
      expect((await put(foreign)).statusCode).toBe(404);
      expect((await put(personal)).statusCode).toBe(404);
      actor = { ...actor, admin: false };
      expect((await put(first)).statusCode).toBe(403);
      expect((await get(first)).statusCode).toBe(403);
      const self = (id: string) =>
        app.inject({
          method: 'GET',
          url: '/api/self/v1/models/protocol-route-graph?modelId=' + id
        });
      expect((await self(personal)).statusCode).toBe(200);
      expect((await self(foreign)).statusCode).toBe(404);
      actor = { ...actor, userId: newEntityId() };
      expect((await self(personal)).statusCode).toBe(404);
      const administrator = { tenantId: tenant, userId: user, admin: true };
      const grant = await service.createGrant(administrator, {
        modelCatalogId: personal,
        scope: 'user',
        subjectId: actor.userId
      });
      expect((await self(personal)).statusCode).toBe(200);
      expect((await put(personal)).statusCode).toBe(403);
      await service.deleteGrant(administrator, grant.id);
      expect((await self(personal)).statusCode).toBe(404);
    } finally {
      await app.close();
      try {
        await dropTestSchema(pool, schema);
      } finally {
        await pool.end();
      }
    }
  },
  120_000
);
