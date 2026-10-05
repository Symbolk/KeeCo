import { reasoningProfile } from './fixtures/model-parameters.js';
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
  createDispatchModelClient,
  resolveAuthorizedModel,
  resolveAuthorizedModelById,
  type CatalogActor,
  type ModelCatalogStore
} from '@keeco/model-gateway';
import {
  modelSemanticDigest,
  parameterProfileDigest,
  type InvocationContext,
  type ModelClient
} from '@keeco/agent-runtime';

/**
 * E01 round-4 defect 3 (round-5 relocation): the dispatch model client
 * verifies the SEALED model semantics at its own — final,
 * post-revalidation — resolution, and quota, adapter and metering all
 * consume that ONE verified result. The client now lives in the
 * @keeco/model-gateway CORE package (imported here directly — an
 * independent worker reuses the same rule without the API assembly).
 * Verified against LOCAL loopback HTTP servers only (no shared PG, no real
 * provider):
 *
 * - positive: a sealed digest produces exactly one request on the sealed
 *   route, and onQuota/wrap see the SAME binding;
 * - interleaving: a route table change BETWEEN dispatch revalidation and the
 *   call (the TOCTOU window) refuses with ZERO requests to either loopback —
 *   proving the revalidator and the client can no longer disagree silently;
 * - a dispatched invocation without a sealed digest refuses (forged/legacy);
 * - legacy calls without an invocation context keep the worker principal and
 *   the default resolution, unchecked by sealed digests.
 */

interface Captured {
  url: string;
  auth: string | null;
  tier: string | undefined;
  body: Record<string, unknown>;
}

const servers: Server[] = [];

async function loopbackProvider(): Promise<{ baseUrl: string; requests: Captured[] }> {
  const requests: Captured[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push({
        url: request.url ?? '',
        auth: request.headers.authorization ?? null,
        tier: request.headers['x-model-tier'] as string | undefined,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      });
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
  provider: { baseUrl: string; apiKey: string; providerKey?: string }
): Promise<void> {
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
    modelId: 'gpt-loopback',
    legacyModelIds: [],
    upstreamModelId: 'gpt-loopback-upstream',
    displayName: 'Loopback',
    protocol: 'openai.chat'
  });
}

const RUN_PRINCIPAL = {
  tenantId: 't1',
  workspaceId: 'default',
  subjectId: 'user-a',
  subjectKind: 'user',
  source: 'http-session'
} as const;

function invocation(
  sealedDigest: string | null,
  catalogId: string | null = null
): InvocationContext {
  return {
    runId: 'run_dispatchtest1',
    callId: 'call_dispatchtes1',
    attemptId: 'att_dispatchtes1',
    generation: 1,
    bindingDigest: `sha256:${'a'.repeat(64)}`,
    principal: RUN_PRINCIPAL,
    modelIdentifier: 'gpt-loopback',
    modelCatalogId: catalogId,
    modelSemanticDigest: sealedDigest,
    agentReleaseId: null,
    // A model call seals no tool fact (round-6: tool is for business targets).
    tool: null
  };
}

/** Seals the digest exactly the way the binding authority does at submission. */
async function sealCurrentDigest(
  store: ModelCatalogStore,
  catalogId?: string
): Promise<{ digest: string; modelCatalogId: string }> {
  const resolve = catalogId === undefined ? resolveAuthorizedModel : resolveAuthorizedModelById;
  const binding = await resolve(
    store,
    new TenantScopeModelAccessPolicy(store),
    { tenantId: 't1', userId: RUN_PRINCIPAL.subjectId },
    catalogId ?? 'gpt-loopback'
  );
  return {
    digest: modelSemanticDigest({
      identifier: 'gpt-loopback',
      modelCatalogId: binding.model.id,
      routeId: binding.route.id,
      providerId: binding.provider.id,
      routeProtocol: binding.route.protocol,
      upstreamModelId: binding.route.upstreamModelId,
      providerBaseUrl: binding.provider.baseUrl
    }),
    modelCatalogId: binding.model.id
  };
}

const resolveDefault = async (store: ModelCatalogStore): Promise<string> => {
  const models = await store.listModels('t1', { ownerUserId: null, status: 'enabled' });
  const first = models[0];
  if (!first) throw new Error('no enabled model in the harness catalog');
  return first.modelId;
};

describe('dispatch model client: sealed semantics verified at the final resolution (round-4 defect 3)', () => {
  it('uses the chosen private model among shared names and never falls back after revocation', async () => {
    const { store, service, credentials } = await makeCatalog();
    const shared = await loopbackProvider();
    const personal = await loopbackProvider();
    await seed(service, { baseUrl: shared.baseUrl, apiKey: 'shared-fixture-key' });
    const own: CatalogActor = { ...ADMIN, userId: RUN_PRINCIPAL.subjectId, managementScope: 'own' };
    const provider = await service.createProvider(own, {
      providerKey: 'personal',
      name: 'Personal',
      baseUrl: personal.baseUrl,
      apiKey: 'personal-fixture-key',
      rpmLimit: null,
      tpmLimit: null
    });
    const model = await service.createModel(own, {
      providerId: provider.id,
      modelId: 'gpt-loopback',
      legacyModelIds: [],
      upstreamModelId: 'personal-upstream',
      displayName: 'Personal',
      protocol: 'openai.chat'
    });
    const sealed = await sealCurrentDigest(store, model.id);
    const seen: string[] = [];
    // No public-name or default lookup is permitted after a model is sealed.
    store.findModelsByIdentifier = async () => {
      throw new Error('Unexpected name lookup');
    };
    const client = createDispatchModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      fallbackPrincipal: { tenantId: 't1', userId: 'worker' },
      resolveDefaultIdentifier: async () => {
        throw new Error('Unexpected default lookup');
      },
      onQuota: async (binding) => {
        seen.push(binding.model.id);
      }
    });
    const request = {
      transcript: [{ role: 'user' as const, content: 'Use my chosen model' }],
      tools: [],
      invocation: invocation(sealed.digest, sealed.modelCatalogId)
    };
    await client.generate(request);
    expect(personal.requests).toHaveLength(1);
    expect(personal.requests[0]?.auth).toBe('Bearer personal-fixture-key');
    expect(personal.requests[0]?.body['model']).toBe('personal-upstream');
    expect(shared.requests).toHaveLength(0);
    expect(seen).toEqual([model.id]);
    await store.updateProvider('t1', provider.id, {
      credentialRef: credentials.seal('rotated-fixture-key')
    });
    await client.generate(request);
    expect(personal.requests[1]?.auth).toBe('Bearer rotated-fixture-key');
    await store.deleteModel('t1', model.id, RUN_PRINCIPAL.subjectId);
    await expect(client.generate(request)).rejects.toMatchObject({ code: 'modelhub_not_found' });
    expect(personal.requests).toHaveLength(2);
    expect(shared.requests).toHaveLength(0);
    expect(seen).toEqual([model.id, model.id]);
  });

  it.each(['modelIdentifier', 'modelCatalogId', 'modelSemanticDigest'] as const)(
    'refuses missing sealed %s before choosing a model',
    async (field) => {
      const { store, credentials } = await makeCatalog();
      let lookups = 0;
      store.getModel = async () => {
        lookups++;
        return null;
      };
      const client = createDispatchModelClient({
        store,
        credentials,
        policy: new TenantScopeModelAccessPolicy(store),
        fallbackPrincipal: { tenantId: 't1', userId: 'worker' },
        resolveDefaultIdentifier: async () => {
          lookups++;
          return 'fallback';
        }
      });
      await expect(
        client.generate({
          transcript: [],
          tools: [],
          invocation: {
            ...invocation(`sha256:${'a'.repeat(64)}`, 'catalog-id'),
            [field]: null
          }
        })
      ).rejects.toThrow('model_route_drift');
      expect(lookups).toBe(0);
    }
  );

  it('sealed digest → exactly one request on the sealed route; quota and metering see the same binding', async () => {
    const { store, service, credentials } = await makeCatalog();
    const providerA = await loopbackProvider();
    await seed(service, { baseUrl: providerA.baseUrl, apiKey: 'sk-dispatch-0001' });
    const sealed = await sealCurrentDigest(store);

    const quotaBindings: string[] = [];
    const wrappedBindings: string[] = [];
    const client: ModelClient = createDispatchModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      fallbackPrincipal: { tenantId: 't1', userId: 'worker-1' },
      resolveDefaultIdentifier: resolveDefault,
      onQuota: async (binding) => {
        quotaBindings.push(binding.model.id);
      },
      wrap: (inner, binding) => {
        wrappedBindings.push(binding.model.id);
        return inner;
      }
    });

    const response = await client.generate({
      transcript: [{ role: 'user', content: 'hello' }],
      tools: [],
      invocation: invocation(sealed.digest, sealed.modelCatalogId)
    });
    expect(response.content).toBe('loopback says hi');
    expect(providerA.requests).toHaveLength(1);
    expect(providerA.requests[0]!.body['model']).toBe('gpt-loopback-upstream');
    // Quota and the metering wrapper consumed the SAME verified resolution.
    expect(quotaBindings).toEqual([sealed.modelCatalogId]);
    expect(wrappedBindings).toEqual([sealed.modelCatalogId]);
  });

  it('route table rotated after sealing (the revalidation↔call window) → refusal with ZERO requests to either loopback', async () => {
    const { store, service, credentials } = await makeCatalog();
    const providerA = await loopbackProvider();
    const providerB = await loopbackProvider();
    await seed(service, { baseUrl: providerA.baseUrl, apiKey: 'sk-dispatch-0002' });
    const sealed = await sealCurrentDigest(store);

    // The interleaving: dispatch revalidation already compared digests against
    // route A; BEFORE the adapter opens its socket the catalog gains a
    // higher-priority route to provider B. The fresh resolution inside
    // generate() now disagrees with the sealed digest → refuse, zero requests.
    const failover = await service.createProvider(ADMIN, {
      providerKey: 'loopback-failover',
      name: 'Failover',
      baseUrl: providerB.baseUrl,
      apiKey: 'sk-fail-0003',
      rpmLimit: null,
      tpmLimit: null
    });
    const current = await resolveAuthorizedModel(
      store,
      new TenantScopeModelAccessPolicy(store),
      { tenantId: 't1', userId: RUN_PRINCIPAL.subjectId },
      'gpt-loopback'
    );
    await service.createManualRoute(ADMIN, {
      modelCatalogId: current.model.id,
      providerId: failover.id,
      upstreamModelId: 'failover-upstream',
      priority: 300,
      weight: 100,
      complianceTags: []
    });

    const quotaCalls: number[] = [];
    const client: ModelClient = createDispatchModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      fallbackPrincipal: { tenantId: 't1', userId: 'worker-1' },
      resolveDefaultIdentifier: resolveDefault,
      onQuota: async () => {
        quotaCalls.push(1);
      }
    });

    await expect(
      client.generate({
        transcript: [{ role: 'user', content: 'hello' }],
        tools: [],
        invocation: invocation(sealed.digest, sealed.modelCatalogId)
      })
    ).rejects.toThrow(/model_route_drift/);
    expect(providerA.requests).toHaveLength(0);
    expect(providerB.requests).toHaveLength(0);
    // Refusal precedes quota: nothing was consumed.
    expect(quotaCalls).toEqual([]);
  });

  it('dispatched invocation without a sealed digest refuses with zero requests', async () => {
    const { store, service, credentials } = await makeCatalog();
    const providerA = await loopbackProvider();
    await seed(service, { baseUrl: providerA.baseUrl, apiKey: 'sk-dispatch-0004' });

    const client: ModelClient = createDispatchModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      fallbackPrincipal: { tenantId: 't1', userId: 'worker-1' },
      resolveDefaultIdentifier: resolveDefault
    });

    await expect(
      client.generate({
        transcript: [{ role: 'user', content: 'hello' }],
        tools: [],
        invocation: invocation(null)
      })
    ).rejects.toThrow(/model_route_drift.*sealed model identity and digest/);
    expect(providerA.requests).toHaveLength(0);
  });

  it('legacy call without an invocation context keeps the worker principal and the default resolution', async () => {
    const { store, service, credentials } = await makeCatalog();
    const providerA = await loopbackProvider();
    await seed(service, { baseUrl: providerA.baseUrl, apiKey: 'sk-dispatch-0005' });

    const client: ModelClient = createDispatchModelClient({
      store,
      policy: new TenantScopeModelAccessPolicy(store),
      credentials,
      fallbackPrincipal: { tenantId: 't1', userId: 'worker-1' },
      resolveDefaultIdentifier: resolveDefault
    });

    const response = await client.generate({
      transcript: [{ role: 'user', content: 'hello' }],
      tools: []
    });
    expect(response.content).toBe('loopback says hi');
    expect(providerA.requests).toHaveLength(1);
  });
});

describe('dispatch parameter profile authority', () => {
  it('compiles sealed values to HTTP and refuses same-revision profile drift before quota or credentials', async () => {
    const { store, service, credentials } = await makeCatalog();
    const server = await loopbackProvider();
    await seed(service, { baseUrl: server.baseUrl, apiKey: 'profile-fixture-key' });
    const sealed = await sealCurrentDigest(store);
    await service.updateModel(ADMIN, sealed.modelCatalogId, {
      protocolCapabilities: { 'openai.chat': { parameterProfile: reasoningProfile } }
    });
    let quota = 0;
    const client = createDispatchModelClient({
      store,
      credentials,
      policy: new TenantScopeModelAccessPolicy(store),
      fallbackPrincipal: { tenantId: 't1', userId: 'user-a' },
      resolveDefaultIdentifier: resolveDefault,
      onQuota: async () => {
        quota++;
      }
    });
    const request = {
      transcript: [],
      tools: [],
      invocation: {
        ...invocation(sealed.digest, sealed.modelCatalogId),
        modelParameterProfileDigest: parameterProfileDigest(reasoningProfile)!,
        modelParameters: { 'reasoning.effort': 'high' }
      }
    };
    await client.generate(request);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      auth: 'Bearer profile-fixture-key',
      tier: 'premium',
      body: { model: 'gpt-loopback-upstream', reasoning_effort: 'high' }
    });
    expect(server.requests[0]!.url).toContain('service_tier=priority');
    expect(quota).toBe(1);
    await expect(
      client.generate({
        ...request,
        invocation: { ...request.invocation, modelParameters: { 'unknown.control': true } }
      })
    ).rejects.toThrow('model_parameters_invalid');
    expect(quota).toBe(1);
    const changed = structuredClone(reasoningProfile);
    changed.controls[0]!.bindings[0]!.path = 'verbosity';
    await service.updateModel(ADMIN, sealed.modelCatalogId, {
      protocolCapabilities: { 'openai.chat': { parameterProfile: changed } }
    });
    await expect(client.generate(request)).rejects.toThrow('model_parameter_profile_drift');
    expect(server.requests).toHaveLength(1);
    expect(quota).toBe(1);
    await expect(
      client.generate({ ...request, invocation: invocation(sealed.digest, sealed.modelCatalogId) })
    ).rejects.toThrow('model_parameter_profile_drift');
  });
});
