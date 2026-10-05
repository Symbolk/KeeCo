import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  TenantScopeModelAccessPolicy,
  createBoundModelClient,
  createDatabaseModelClient,
  resolveAuthorizedModel,
  type CatalogActor,
  type ModelCatalogStore
} from '@keeco/model-gateway';

/**
 * E01 round-2 defect 3: model client configuration and the bound client's
 * semantics, verified against LOCAL loopback HTTP servers only — no shared
 * PG, no real provider. Asserts the outgoing wire body (max_tokens), timeout
 * behavior, single-resolution semantics of createBoundModelClient, and pure
 * credential rotation at the call boundary.
 */

interface Captured {
  url: string;
  auth: string | null;
  body: Record<string, unknown>;
}

const servers: Server[] = [];

async function loopbackProvider(options: { delayMs?: number } = {}): Promise<{
  baseUrl: string;
  requests: Captured[];
}> {
  const requests: Captured[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push({
        url: request.url ?? '',
        auth: request.headers.authorization ?? null,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      });
      const finish = () =>
        respondJson(response, {
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'loopback says hi' },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
        });
      if (options.delayMs) setTimeout(finish, options.delayMs);
      else finish();
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests };
}

function respondJson(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        })
    )
  );
});

const ADMIN: CatalogActor = {
  tenantId: 't1',
  userId: 'admin-1',
  admin: true,
  managementScope: 'platform'
};
const USER_A: CatalogActor = { tenantId: 't1', userId: 'user-a', admin: false };

async function makeCatalog(): Promise<{
  store: ModelCatalogStore;
  service: ModelCatalogService;
  credentials: ProviderCredentialResolver;
}> {
  const store = new InMemoryModelCatalogStore();
  const credentials = new ProviderCredentialResolver(
    new SecretsBox({ masterKey: generateMasterKey() })
  );
  const service = new ModelCatalogService(
    store,
    credentials,
    new ProviderProbe({ store, credentials, fetchImpl: fetch }),
    new TenantScopeModelAccessPolicy(store)
  );
  return { store, service, credentials };
}

async function seed(
  service: ModelCatalogService,
  provider: { baseUrl: string; apiKey: string; providerKey?: string },
  model: { modelId: string; upstreamModelId?: string } = { modelId: 'gpt-loopback' }
): Promise<{ providerId: string }> {
  const created = await service.createProvider(ADMIN, {
    providerKey: provider.providerKey ?? 'loopback-main',
    name: 'Loopback',
    baseUrl: provider.baseUrl,
    apiKey: provider.apiKey,
    rpmLimit: null,
    tpmLimit: null
  });
  await service.createModel(ADMIN, {
    providerId: created.id,
    modelId: model.modelId,
    legacyModelIds: [],
    upstreamModelId: model.upstreamModelId ?? `${model.modelId}-upstream`,
    displayName: model.modelId,
    protocol: 'openai.chat'
  });
  return { providerId: created.id };
}

const generate = (client: ReturnType<typeof createDatabaseModelClient>) =>
  client.generate({ transcript: [{ role: 'user', content: 'hello' }], tools: [] });

describe('database/bound model clients over a loopback provider', () => {
  it('forwards caller maxTokens/timeoutMs — the outgoing max_tokens is the caller value', async () => {
    const { service, store, credentials } = await makeCatalog();
    const provider = await loopbackProvider();
    await seed(service, { baseUrl: provider.baseUrl, apiKey: 'sk-loop-0001' });
    const client = createDatabaseModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      principal: { tenantId: 't1', userId: 'user-a' },
      identifier: 'gpt-loopback',
      maxTokens: 777
    });
    const response = await generate(client);
    expect(response.content).toBe('loopback says hi');
    expect(provider.requests).toHaveLength(1);
    // Round-2 regression: the refactored path dropped maxTokens/timeoutMs and
    // silently sent the 8192 default. The caller's value must reach the wire.
    expect(provider.requests[0]!.body['max_tokens']).toBe(777);
    expect(provider.requests[0]!.body['model']).toBe('gpt-loopback-upstream');
  });

  it('applies the caller timeoutMs against a slow loopback server', async () => {
    const { service, store, credentials } = await makeCatalog();
    const provider = await loopbackProvider({ delayMs: 500 });
    await seed(service, { baseUrl: provider.baseUrl, apiKey: 'sk-loop-0002' });
    const client = createDatabaseModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      principal: { tenantId: 't1', userId: 'user-a' },
      identifier: 'gpt-loopback',
      timeoutMs: 80
    });
    const started = Date.now();
    await expect(generate(client)).rejects.toMatchObject({ code: 'provider_timeout' });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('bound client keeps ONE resolution: catalog changes do not reroute it, rotation does re-key it', async () => {
    const { service, store, credentials } = await makeCatalog();
    const original = await loopbackProvider();
    const failover = await loopbackProvider();
    const seeded = await seed(service, {
      baseUrl: original.baseUrl,
      apiKey: 'sk-bound-0001'
    });

    // The single resolution the dispatcher verified.
    const binding = await resolveAuthorizedModel(
      store,
      new TenantScopeModelAccessPolicy(store),
      { tenantId: 't1', userId: 'user-a' },
      'gpt-loopback'
    );
    const bound = createBoundModelClient({
      binding,
      credentials,
      currentProvider: (providerId) => store.getProvider('t1', providerId)
    });

    // Re-route the catalog to a different provider (failover) and rotate the
    // original provider's key AFTER the binding was sealed.
    const failoverProvider = await service.createProvider(ADMIN, {
      providerKey: 'loopback-failover',
      name: 'Failover',
      baseUrl: failover.baseUrl,
      apiKey: 'sk-fail-0003',
      rpmLimit: null,
      tpmLimit: null
    });
    await service.createManualRoute(ADMIN, {
      modelCatalogId: binding.model.id,
      providerId: failoverProvider.id,
      upstreamModelId: 'failover-upstream',
      priority: 300,
      weight: 100,
      complianceTags: []
    });
    await service.updateProvider(ADMIN, seeded.providerId, { apiKey: 'sk-bound-0002' });

    // Bound client: SAME resolution — still the original provider's URL and
    // upstream model (no re-resolution), but the ROTATED key (credentials are
    // read per call at the boundary; rotation is not semantic drift).
    const response = await generate(bound);
    expect(response.content).toBe('loopback says hi');
    expect(original.requests).toHaveLength(1);
    expect(failover.requests).toHaveLength(0);
    expect(original.requests[0]!.url).toBe('/v1/chat/completions');
    expect(original.requests[0]!.auth).toBe('Bearer sk-bound-0002');
    expect(original.requests[0]!.body['model']).toBe('gpt-loopback-upstream');

    // Contrast: the re-resolving database client picks the failover route —
    // exactly the drift the dispatch revalidator must catch by digest.
    const reResolving = createDatabaseModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      principal: { tenantId: 't1', userId: 'user-a' },
      identifier: 'gpt-loopback'
    });
    await generate(reResolving);
    expect(failover.requests).toHaveLength(1);
    expect(failover.requests[0]!.body['model']).toBe('failover-upstream');

    // Authorization stays per principal even on the bound path: a fresh
    // resolution for another user of a private model fails closed.
    const ownProvider = await service.createProvider(USER_A, {
      providerKey: 'loopback-mine',
      name: 'Mine',
      baseUrl: original.baseUrl,
      apiKey: 'sk-mine-0004',
      rpmLimit: null,
      tpmLimit: null
    });
    const privateModel = await service.createModel(USER_A, {
      providerId: ownProvider.id,
      modelId: 'private-loopback',
      legacyModelIds: [],
      upstreamModelId: 'private-upstream',
      displayName: 'Private',
      protocol: 'openai.chat'
    });
    expect(privateModel.ownerUserId).toBe('user-a');
    await expect(
      resolveAuthorizedModel(
        store,
        new TenantScopeModelAccessPolicy(store),
        {
          tenantId: 't1',
          userId: 'user-b'
        },
        'private-loopback'
      )
    ).rejects.toMatchObject({ code: 'model_not_authorized' });
  });
});

/**
 * E01 round-3 defect 2: with an authoritative currentProvider configured, the
 * credential path fails closed. Lookup failure, provider deletion, provider
 * disablement, credential removal and semantic drift each refuse with ZERO
 * external requests — never a silent fallback to the pinned snapshot key, and
 * never a fresh credential sent to a stale address. Pure rotation (previous
 * describe) stays the only authority change that keeps the call flowing.
 */
describe('bound client fails closed when the credential authority degrades (E01 round-3)', () => {
  interface AuthorityOptions {
    status?: 'active' | 'disabled';
    baseUrl?: string;
    /** The authoritative row answers with no stored credential (revoked/cleared). */
    clearCredential?: boolean;
  }

  async function boundFixture(
    options: AuthorityOptions = {},
    readOverride?: (
      providerId: string
    ) => Promise<Awaited<ReturnType<ModelCatalogStore['getProvider']>>>
  ) {
    const { service, store, credentials } = await makeCatalog();
    const provider = await loopbackProvider();
    const seeded = await seed(service, { baseUrl: provider.baseUrl, apiKey: 'sk-authority-0001' });
    // The single resolution the dispatcher verified and sealed.
    const binding = await resolveAuthorizedModel(
      store,
      new TenantScopeModelAccessPolicy(store),
      { tenantId: 't1', userId: 'user-a' },
      'gpt-loopback'
    );
    // Authority changes happen AFTER the binding was sealed.
    if (options.status)
      await service.updateProvider(ADMIN, seeded.providerId, { status: options.status });
    if (options.baseUrl)
      await service.updateProvider(ADMIN, seeded.providerId, { baseUrl: options.baseUrl });
    const read =
      readOverride ??
      (options.clearCredential
        ? async (providerId: string) => {
            const row = await store.getProvider('t1', providerId);
            return row ? { ...row, credentialRef: '' } : null;
          }
        : (providerId: string) => store.getProvider('t1', providerId));
    const bound = createBoundModelClient({ binding, credentials, currentProvider: read });
    return { bound, provider };
  }

  const failureOf = async (
    client: ReturnType<typeof createDatabaseModelClient>
  ): Promise<{ code?: string; message: string }> => {
    const failure = await generate(client).then(
      () => null,
      (error: { code?: string; message: string }) => error
    );
    if (!failure) throw new Error('generate unexpectedly succeeded');
    return failure;
  };

  it('lookup failure refuses with zero requests and leaks no database detail', async () => {
    const { bound, provider } = await boundFixture({}, () =>
      Promise.reject(new Error('ECONNREFUSED postgres://admin:supersecret@db.internal:5432/prod'))
    );
    const failure = await failureOf(bound);
    expect(failure.code).toBe('modelhub_unavailable');
    // The refusal is generic: nothing from the authority's error survives.
    expect(failure.message).not.toContain('supersecret');
    expect(failure.message).not.toContain('postgres://');
    expect(provider.requests).toHaveLength(0);
  });

  it('provider deleted (authoritative row answers null) refuses with zero requests', async () => {
    const { bound, provider } = await boundFixture({}, async () => null);
    const failure = await failureOf(bound);
    expect(failure.code).toBe('model_route_unavailable');
    expect(failure.message).toContain('no longer exists');
    expect(provider.requests).toHaveLength(0);
  });

  it('provider disabled refuses with zero requests', async () => {
    const { bound, provider } = await boundFixture({ status: 'disabled' });
    const failure = await failureOf(bound);
    expect(failure.code).toBe('model_route_unavailable');
    expect(failure.message).toContain('not active');
    expect(provider.requests).toHaveLength(0);
  });

  it('credential removed from the authoritative row refuses with zero requests', async () => {
    const { bound, provider } = await boundFixture({ clearCredential: true });
    const failure = await failureOf(bound);
    expect(failure.code).toBe('modelhub_credential_unavailable');
    expect(failure.message).not.toContain('sk-authority');
    expect(provider.requests).toHaveLength(0);
  });

  it('baseUrl drift on the current row refuses — no fresh credential to a stale address', async () => {
    const { bound, provider } = await boundFixture({
      baseUrl: 'http://127.0.0.1:1/v1-moved'
    });
    const failure = await failureOf(bound);
    expect(failure.code).toBe('model_route_unavailable');
    expect(failure.message).toContain('baseUrl');
    // Nothing left the process: not to the pinned (now stale) address, and
    // not to the drifted one either.
    expect(provider.requests).toHaveLength(0);
  });
});
