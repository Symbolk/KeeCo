import { createModelProviderFetch } from '@keeco/model-gateway';
import { newEntityId } from '@keeco/ids';
import { accountWorld, managementCookie } from './helpers/account-world.js';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';

/**
 * P09 batch 3 assembly: a database-resolved model run is metered end to end —
 * the settled call lands exactly one usage event with catalog pricing applied,
 * readable through the admin HTTP surface; provider rpm quota is enforced on
 * the call path. Loopback mock provider only; no real vendor traffic.
 */

const TEST_MASTER_KEY = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const tenantId = newEntityId();
const databaseConfig = resolve(
  process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
);
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

async function waitForRun(
  server: FastifyInstance,
  runId: string,
  cookieHeader: string,
  timeoutMs = 10_000
): Promise<{ status: string; output: string | null }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const fetched = await server.inject({
      url: `/api/v1/runs/${runId}`,
      headers: { cookie: cookieHeader }
    });
    const { run } = fetched.json() as { run: { status: string; output: string | null } };
    if (['succeeded', 'failed', 'canceled'].includes(run.status)) return run;
    if (Date.now() > deadline) throw new Error(`run ${runId} did not settle (${run.status})`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 20));
  }
}

describePg('metered model call path (PostgreSQL)', () => {
  async function setup(): Promise<{ server: FastifyInstance; adminCookie: string }> {
    const { app, identity, accounts, config } = await accountWorld(
      cleanup,
      'resource_api',
      {
        runtime: { tenantId },
        secrets: { masterKey: TEST_MASTER_KEY }
      },
      { modelProviderFetch: createModelProviderFetch({ allowPrivate: true }) }
    );
    const built = { app };
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });

    const login = await accounts.login({
      email: 'admin@example.com',
      password: 'admin-password-1',
      ip: null,
      userAgent: null
    });
    if (!login) throw new Error('test login failed');
    return {
      server: built.app,
      adminCookie: await managementCookie(
        app,
        `${config.identity.cookieName}=${login.token}`,
        'admin-password-1',
        tenantId
      )
    };
  }

  function loopbackProvider(): Promise<string> {
    const upstream = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              { message: { role: 'assistant', content: 'metered' }, finish_reason: 'stop' }
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 1000, total_tokens: 2000 }
          })
        );
      });
    });
    return new Promise((resolveListen) => {
      upstream.listen(0, '127.0.0.1', () => {
        cleanup.push(
          () => new Promise((resolveClose) => upstream.close(() => resolveClose(undefined)))
        );
        resolveListen(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
      });
    });
  }

  async function seedCatalog(
    server: FastifyInstance,
    adminCookie: string,
    baseUrl: string,
    rpmLimit?: number
  ): Promise<void> {
    const provider = await server.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: { cookie: adminCookie, 'x-keeco-credential-audience': 'management' },
      payload: {
        providerKey: 'loopback',
        name: 'Loopback',
        baseUrl,
        apiKey: 'sk-metering-fixture',
        ...(rpmLimit !== undefined ? { rpmLimit } : {})
      }
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const providerId = (provider.json() as { data: { id: string } }).data.id;
    const model = await server.inject({
      method: 'POST',
      url: '/api/v1/models',
      headers: { cookie: adminCookie, 'x-keeco-credential-audience': 'management' },
      payload: {
        providerId,
        modelId: 'metered-model',
        upstreamModelId: 'metered-upstream',
        name: 'Metered',
        pricing: { currency: 'USD', inputPer1k: '0.002', outputPer1k: '0.01' }
      }
    });
    expect(model.statusCode, model.body).toBe(201);
    const modelCatalogId = model.json().data.id;
    const management = { cookie: adminCookie, 'x-keeco-credential-audience': 'management' };
    const grant = await server.inject({
      method: 'POST',
      url: '/api/v1/model-grants',
      headers: management,
      payload: { modelCatalogId, scope: 'tenant', subjectId: tenantId }
    });
    expect(grant.statusCode, grant.body).toBe(201);
    const preferred = await server.inject({
      method: 'POST',
      url: '/api/v1/models/catalog-default',
      headers: management,
      payload: { modelCatalogId }
    });
    expect(preferred.statusCode, preferred.body).toBe(200);
  }

  it('meters a settled run exactly once with catalog pricing, readable via HTTP', async () => {
    const baseUrl = await loopbackProvider();
    const { server, adminCookie } = await setup();
    await seedCatalog(server, adminCookie, baseUrl);

    const submitted = await server.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { idempotencyKey: 'metered-loop-0001', prompt: 'bill me', tools: [] }
    });
    expect(submitted.statusCode, submitted.body).toBe(202);
    const { run } = submitted.json() as { run: { runId: string } };
    const settled = await waitForRun(server, run.runId, adminCookie);
    expect(settled.status).toBe('succeeded');

    const events = await server.inject({
      url: '/api/v1/usage/events',
      headers: { cookie: adminCookie, 'x-keeco-credential-audience': 'management' }
    });
    const rows = (events.json() as { data: Record<string, unknown>[] }).data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenantId,
      modelId: 'metered-model',
      protocol: 'openai.chat',
      status: 'succeeded',
      currency: 'USD',
      // 1000 in × $0.002/1k + 1000 out × $0.01/1k = 0.012 USD = 12000 micros.
      costMicros: '12000'
    });
    expect((rows[0]?.['usage'] as { totalTokens: number }).totalTokens).toBe(2000);

    const totals = await server.inject({
      url: '/api/v1/usage/totals',
      headers: { cookie: adminCookie, 'x-keeco-credential-audience': 'management' }
    });
    const data = (totals.json() as { data: Record<string, unknown> }).data;
    expect(data['requests']).toBe(1);
    expect(data['costByCurrency']).toEqual([{ currency: 'USD', micros: '12000' }]);

    const status = (await server.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string }[];
    };
    expect(status.components.find((c) => c.id === 'metering')?.state).toBe('active');
  });

  it('enforces provider rpm quota on the call path', async () => {
    const baseUrl = await loopbackProvider();
    const { server, adminCookie } = await setup();
    await seedCatalog(server, adminCookie, baseUrl, 1);

    const first = await server.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { idempotencyKey: 'quota-loop-0001', prompt: 'first', tools: [] }
    });
    expect(first.statusCode, first.body).toBe(202);
    const firstRun = (first.json() as { run: { runId: string } }).run;
    expect((await waitForRun(server, firstRun.runId, adminCookie)).status).toBe('succeeded');

    // Second call inside the same minute exceeds rpm=1: the run fails and no
    // second usage event is billed (the upstream was never called).
    const second = await server.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { idempotencyKey: 'quota-loop-0002', prompt: 'second', tools: [] }
    });
    expect(second.statusCode, second.body).toBe(202);
    const secondRun = (second.json() as { run: { runId: string } }).run;
    expect((await waitForRun(server, secondRun.runId, adminCookie)).status).toBe('failed');

    const events = await server.inject({
      url: '/api/v1/usage/events',
      headers: { cookie: adminCookie, 'x-keeco-credential-audience': 'management' }
    });
    expect((events.json() as { data: unknown[] }).data).toHaveLength(1);
  });
});
