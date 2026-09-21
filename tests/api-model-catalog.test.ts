import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { SecretsBox } from '@keeco/secrets';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  type CatalogActor
} from '@keeco/model-gateway';
import { registerModelCatalogRoutes } from '../apps/api/src/model-catalog.js';

/**
 * REST-surface tests for the model catalog. buildApp wiring belongs to P00,
 * so these register the routes on a bare Fastify instance with an explicit
 * dev-fixture actor resolver (header-driven; production identity is P01's).
 */

const CANARY = 'sk-live-do-not-leak-1234';

function fixtureActor(header: string | undefined): CatalogActor {
  // Dev fixture only: x-test-user names the acting user; "admin-1" carries
  // the tenant-admin bit. Real actor resolution is injected by P00/P01.
  const userId = header ?? 'admin-1';
  return { tenantId: 't1', userId, admin: userId === 'admin-1' };
}

async function server(
  fakeFetch: { impl: typeof fetch } = { impl: fetch }
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const store = new InMemoryModelCatalogStore();
  const credentials = new ProviderCredentialResolver(
    new SecretsBox({ masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' })
  );
  const probe = new ProviderProbe({
    store,
    credentials,
    fetchImpl: ((input: string | URL | Request, init?: RequestInit) =>
      fakeFetch.impl(input, init)) as typeof fetch
  });
  const service = new ModelCatalogService(
    store,
    credentials,
    probe,
    new TenantScopeModelAccessPolicy(store)
  );
  registerModelCatalogRoutes(app, {
    service,
    resolveActor: (request) => fixtureActor(request.headers['x-test-user'] as string | undefined)
  });
  return app;
}

const admin = { 'x-test-user': 'admin-1' };
const userA = { 'x-test-user': 'user-a' };
const userB = { 'x-test-user': 'user-b' };

describe('model catalog API', () => {
  it('creates providers with write-only keys and masked views', async () => {
    const app = await server();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: admin,
      payload: {
        providerKey: 'openai-main',
        name: 'OpenAI',
        baseUrl: 'https://provider.example.com/v1',
        apiKey: CANARY
      }
    });
    expect(created.statusCode).toBe(201);
    const provider = (created.json() as { data: Record<string, unknown> }).data;
    expect(provider['hasCredential']).toBe(true);
    expect(provider['credentialStatus']).toBe('ok');
    expect(provider['apiKeyPreview']).toBe('sk***34');
    expect(JSON.stringify(provider)).not.toContain(CANARY);
    expect(provider['credentialRef']).toBeUndefined();

    const update = await app.inject({
      method: 'POST',
      url: `/api/v1/model-providers/update?id=${provider['id']}`,
      headers: admin,
      payload: { name: 'Renamed' }
    });
    expect(update.statusCode).toBe(200);
    expect((update.json() as { data: { apiKeyPreview: string } }).data.apiKeyPreview).toBe(
      'sk***34'
    );
    await app.close();
  });

  it('rejects non-admin access to the admin surface and validates bodies', async () => {
    const app = await server();
    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/model-providers',
      headers: userA
    });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toMatchObject({
      error: { code: 'modelhub_unauthorized' }
    });

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: admin,
      payload: { providerKey: '', name: 'x', baseUrl: 'not-a-url' }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({
      error: { code: 'modelhub_invalid_request', requestId: expect.any(String) }
    });
    await app.close();
  });

  it('lists models with the legacy pagination envelope', async () => {
    const app = await server();
    const provider = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/model-providers',
          headers: admin,
          payload: {
            providerKey: 'openai-main',
            name: 'OpenAI',
            baseUrl: 'https://provider.example.com/v1',
            apiKey: 'sk-admin'
          }
        })
      ).json() as { data: { id: string } }
    ).data;
    for (const modelId of ['m-one', 'm-two', 'm-three']) {
      await app.inject({
        method: 'POST',
        url: '/api/v1/models',
        headers: admin,
        payload: {
          providerId: provider.id,
          modelId,
          upstreamModelId: `${modelId}-up`,
          displayName: modelId
        }
      });
    }
    const plain = await app.inject({ method: 'GET', url: '/api/v1/models', headers: admin });
    expect(plain.json()).not.toHaveProperty('pagination');
    expect((plain.json() as { data: unknown[] }).data).toHaveLength(3);

    const paged = await app.inject({
      method: 'GET',
      url: '/api/v1/models?current=2&pageSize=2',
      headers: admin
    });
    const body = paged.json() as {
      data: unknown[];
      pagination: { current: number; pageSize: number; total: number };
    };
    expect(body.data).toHaveLength(1);
    expect(body.pagination).toEqual({ current: 2, pageSize: 2, total: 3 });

    const firstModelId = (plain.json() as { data: { id: string }[] }).data[0]!.id;
    const routes = await app.inject({
      method: 'GET',
      url: `/api/v1/models/routes?id=${firstModelId}`,
      headers: admin
    });
    expect(routes.statusCode).toBe(200);
    const routeList = (routes.json() as { data: { routeKind: string }[] }).data;
    expect(routeList.map((r) => r.routeKind)).toEqual(['catalog_default']);
    await app.close();
  });

  it('serves self views: execution includes platform, authoring is own only', async () => {
    const app = await server();
    const provider = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/model-providers',
          headers: admin,
          payload: {
            providerKey: 'openai-main',
            name: 'OpenAI',
            baseUrl: 'https://provider.example.com/v1',
            apiKey: 'sk-admin'
          }
        })
      ).json() as { data: { id: string } }
    ).data;
    await app.inject({
      method: 'POST',
      url: '/api/v1/models',
      headers: admin,
      payload: {
        providerId: provider.id,
        modelId: 'gpt-pro',
        upstreamModelId: 'gpt-pro-up',
        displayName: 'GPT Pro'
      }
    });
    const own = await app.inject({
      method: 'POST',
      url: '/api/self/v1/maas/providers',
      headers: userA,
      payload: {
        providerKey: 'mine',
        name: 'Mine',
        baseUrl: 'https://mine.example.com/v1',
        apiKey: 'sk-mine-0011'
      }
    });
    expect(own.statusCode).toBe(201);
    const ownProvider = (own.json() as { data: { id: string; ownerUserId: string } }).data;
    expect(ownProvider.ownerUserId).toBe('user-a');
    const privateModel = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/maas/models',
          headers: userA,
          payload: {
            providerId: ownProvider.id,
            modelId: 'private-a',
            upstreamModelId: 'private-a-up',
            displayName: 'Private A'
          }
        })
      ).json() as { data: { id: string } }
    ).data;

    const execution = await app.inject({
      method: 'GET',
      url: '/api/self/v1/models?view=execution',
      headers: userA
    });
    const execIds = (execution.json() as { data: { modelId: string }[] }).data
      .map((m) => m.modelId)
      .sort();
    expect(execIds).toEqual(['gpt-pro', 'private-a']);

    const authoring = await app.inject({
      method: 'GET',
      url: '/api/self/v1/models?view=authoring',
      headers: userA
    });
    expect(
      (authoring.json() as { data: { modelId: string }[] }).data.map((m) => m.modelId)
    ).toEqual(['private-a']);

    const bExecution = await app.inject({
      method: 'GET',
      url: '/api/self/v1/models?view=execution',
      headers: userB
    });
    expect(
      (bExecution.json() as { data: { modelId: string }[] }).data.map((m) => m.modelId)
    ).toEqual(['gpt-pro']);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/self/v1/models/detail?modelId=${privateModel.id}`,
      headers: userB
    });
    expect(detail.statusCode).toBe(404);
    await app.close();
  });

  it('owns the maas model lifecycle: create, list own, update and delete by query id', async () => {
    const app = await server();
    const provider = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/maas/providers',
          headers: userA,
          payload: {
            providerKey: 'mine',
            name: 'Mine',
            baseUrl: 'https://mine.example.com/v1',
            apiKey: 'sk-mine-0011'
          }
        })
      ).json() as { data: { id: string } }
    ).data;
    const model = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/self/v1/maas/models',
          headers: userA,
          payload: {
            providerId: provider.id,
            modelId: 'private-a',
            upstreamModelId: 'private-a-up',
            displayName: 'Private A'
          }
        })
      ).json() as { data: { id: string; ownerUserId: string } }
    ).data;
    expect(model.ownerUserId).toBe('user-a');

    const mine = await app.inject({
      method: 'GET',
      url: '/api/self/v1/maas/models',
      headers: userA
    });
    expect((mine.json() as { data: { id: string }[] }).data.map((m) => m.id)).toEqual([model.id]);
    const theirs = await app.inject({
      method: 'GET',
      url: '/api/self/v1/maas/models',
      headers: userB
    });
    expect((theirs.json() as { data: unknown[] }).data).toHaveLength(0);

    const renamed = await app.inject({
      method: 'POST',
      url: `/api/self/v1/maas/models/update?id=${model.id}`,
      headers: userA,
      payload: { displayName: 'Private A v2' }
    });
    expect(renamed.statusCode).toBe(200);
    expect((renamed.json() as { data: { displayName: string } }).data.displayName).toBe(
      'Private A v2'
    );

    // Another user cannot touch A's row even with the id in hand.
    const hijack = await app.inject({
      method: 'POST',
      url: `/api/self/v1/maas/models/delete?id=${model.id}`,
      headers: userB
    });
    expect(hijack.statusCode).toBe(404);

    const removed = await app.inject({
      method: 'POST',
      url: `/api/self/v1/maas/models/delete?id=${model.id}`,
      headers: userA
    });
    expect(removed.statusCode).toBe(200);
    expect((removed.json() as { data: { status: string } }).data.status).toBe('deleted');
    await app.close();
  });

  it('runs discovery and protocol checks against the provider, recording evidence', async () => {
    const fakeFetch = { impl: fetch as typeof fetch };
    const app = await server(fakeFetch);
    const provider = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/model-providers',
          headers: admin,
          payload: {
            providerKey: 'openai-main',
            name: 'OpenAI',
            baseUrl: 'https://provider.example.com/v1',
            apiKey: 'sk-admin'
          }
        })
      ).json() as { data: { id: string } }
    ).data;
    fakeFetch.impl = (async () =>
      new Response(JSON.stringify({ data: [{ id: 'disc-1' }, { id: 'disc-2' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })) as typeof fetch;
    const discovered = await app.inject({
      method: 'POST',
      url: '/api/v1/model-providers/discover-models',
      headers: admin,
      payload: { providerId: provider.id }
    });
    expect(discovered.statusCode).toBe(200);
    const discoveryBody = discovered.json() as {
      data: { id: string; ownedBy: string | null }[];
      models: { id: string }[];
      pagination: { total: number; hasMore: boolean };
    };
    expect(discoveryBody.data).toEqual([
      { id: 'disc-1', displayName: null, ownedBy: null, contextLength: null, createdAt: null },
      { id: 'disc-2', displayName: null, ownedBy: null, contextLength: null, createdAt: null }
    ]);
    expect(discoveryBody.models.map((m) => m.id)).toEqual(['disc-1', 'disc-2']);
    expect(discoveryBody.pagination).toMatchObject({ total: 2, hasMore: false });

    // models/check is the same discovery, addressed by query id.
    const checked = await app.inject({
      method: 'POST',
      url: `/api/v1/model-providers/models/check?id=${provider.id}`,
      headers: admin
    });
    expect((checked.json() as { data: { id: string }[] }).data).toHaveLength(2);

    fakeFetch.impl = (async () =>
      new Response('{"error":"denied"}', { status: 401 })) as typeof fetch;
    const check = await app.inject({
      method: 'POST',
      url: `/api/v1/model-providers/protocols/check?id=${provider.id}&protocol=openai.chat`,
      headers: admin
    });
    expect(check.statusCode).toBe(200);
    const record = (check.json() as { data: Record<string, unknown> }).data;
    expect(record['status']).toBe('failed');
    expect(record['failureKind']).toBe('auth_rejected');
    expect(record['endpointPath']).toBe('/v1/chat/completions');

    const history = await app.inject({
      method: 'GET',
      url: `/api/v1/model-providers/protocol-checks?id=${provider.id}`,
      headers: admin
    });
    expect((history.json() as { data: unknown[] }).data).toHaveLength(1);

    const badProtocol = await app.inject({
      method: 'POST',
      url: `/api/v1/model-providers/protocols/check?id=${provider.id}&protocol=made.up`,
      headers: admin
    });
    expect(badProtocol.statusCode).toBe(400);
    await app.close();
  });

  it('round-trips runtime preferences for the acting user', async () => {
    const app = await server();
    const provider = (
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/model-providers',
          headers: admin,
          payload: {
            providerKey: 'openai-main',
            name: 'OpenAI',
            baseUrl: 'https://provider.example.com/v1',
            apiKey: 'sk-admin'
          }
        })
      ).json() as { data: { id: string } }
    ).data;
    await app.inject({
      method: 'POST',
      url: '/api/v1/models',
      headers: admin,
      payload: {
        providerId: provider.id,
        modelId: 'gpt-pro',
        upstreamModelId: 'gpt-pro-up',
        displayName: 'GPT Pro'
      }
    });
    const saved = await app.inject({
      method: 'POST',
      url: '/api/self/v1/runtime/model-preference/update',
      headers: userA,
      payload: { modelScope: 'personal', defaultModelId: 'gpt-pro', defaultModelName: 'GPT Pro' }
    });
    expect(saved.statusCode).toBe(200);
    const read = await app.inject({
      method: 'GET',
      url: '/api/self/v1/runtime/model-preference?modelScope=personal',
      headers: userA
    });
    const pref = (read.json() as { data: { defaultModelId: string; defaultModelName: string } })
      .data;
    expect(pref.defaultModelId).toBe('gpt-pro');
    expect(pref.defaultModelName).toBe('GPT Pro');

    // A preference for a model the user cannot run is rejected.
    const denied = await app.inject({
      method: 'POST',
      url: '/api/self/v1/runtime/model-preference/update',
      headers: userA,
      payload: { modelScope: 'personal', defaultModelId: 'no-such-model' }
    });
    expect(denied.statusCode).toBe(404);
    await app.close();
  });
});
