import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { generateMasterKey, SecretsBox } from '@keeco/secrets';
import {
  InMemoryModelCatalogStore,
  ModelCatalogService,
  ProviderProbe,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  createModelProviderFetch
} from '@keeco/model-gateway';

const actor = {
  tenantId: newEntityId(),
  userId: newEntityId(),
  admin: false,
  managementScope: 'own' as const
};
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
async function listen(handler: RequestListener) {
  const server = createServer(handler);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  servers.push(server);
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}
async function provider(baseUrl: string, fetchImpl?: typeof fetch) {
  const store = new InMemoryModelCatalogStore();
  const credentials = new ProviderCredentialResolver(
    new SecretsBox({ masterKey: generateMasterKey() })
  );
  const probe = new ProviderProbe({ store, credentials, ...(fetchImpl ? { fetchImpl } : {}) });
  const service = new ModelCatalogService(
    store,
    credentials,
    probe,
    new TenantScopeModelAccessPolicy(store)
  );
  const { id } = await service.createProvider(actor, {
    name: 'Probe',
    providerKey: 'custom',
    apiKey: 'fixture-only',
    baseUrl
  });
  return { service, id };
}

it('blocks Web probes to loopback before connecting while allowing the personal host to discover local models', async () => {
  let hits = 0;
  const url = await listen((_req, res) => {
    hits++;
    res.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
  });
  const web = await provider(url);
  await expect(web.service.discoverModels(actor, web.id)).rejects.toMatchObject({
    code: 'modelhub_unavailable'
  });
  await expect(web.service.checkProtocol(actor, web.id, 'openai.chat')).resolves.toMatchObject({
    status: 'failed'
  });
  expect(hits).toBe(0);
  const local = await provider(url, createModelProviderFetch({ allowPrivate: true }));
  await expect(local.service.discoverModels(actor, local.id)).resolves.toMatchObject([
    { upstreamModelId: 'local-model' }
  ]);
  expect(hits).toBe(1);
});

it.each([
  ['anthropic.messages', 'x-api-key'],
  ['gemini.generate_content', 'x-goog-api-key']
])('never forwards %s credentials to a redirect destination', async (protocol, header) => {
  let redirected = 0;
  const target = await listen((_req, res) => {
    redirected++;
    res.end('{}');
  });
  const seen: unknown[] = [];
  const url = await listen((req, res) => {
    seen.push(req.headers[header!]);
    res.writeHead(307, { location: target });
    res.end();
  });
  for (const transport of [fetch, createModelProviderFetch({ allowPrivate: true })]) {
    const { service, id } = await provider(url, transport);
    await expect(service.checkProtocol(actor, id, protocol!)).resolves.toMatchObject({
      status: 'failed'
    });
  }
  expect(seen).toEqual(['fixture-only', 'fixture-only']);
  expect(redirected).toBe(0);
});
