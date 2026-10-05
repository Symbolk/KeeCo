import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P00 assembly-level wiring tests for the database model catalog: config
 * schema, route registration behind the session guard, role-derived admin
 * bit, and one full "database-resolved model → run" loop against a loopback
 * mock provider. The catalog domain itself is covered by
 * tests/model-catalog.test.ts and tests/api-model-catalog.test.ts (P03).
 */

// Standard base64 of 32 bytes (01 02 … 20) — a test fixture, not a real key.
const TEST_MASTER_KEY = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=';
const CANARY = 'sk-wiring-canary-5678';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('secrets configuration schema', () => {
  it('defaults to null and rejects a keyless block without the dev fallback', () => {
    expect(configSchema.parse({}).secrets).toBeNull();
    expect(configSchema.safeParse({ secrets: {} }).success).toBe(false);
    expect(configSchema.safeParse({ secrets: { masterKey: 'too-short' } }).success).toBe(false);
  });
  it('accepts a 32-byte base64 master key or an explicit dev fallback', () => {
    const withKey = configSchema.parse({ secrets: { masterKey: TEST_MASTER_KEY } });
    expect(withKey.secrets?.masterKey).toBe(TEST_MASTER_KEY);
    expect(withKey.secrets?.previousMasterKeys).toEqual([]);
    expect(withKey.secrets?.allowDevFallback).toBe(false);
    expect(configSchema.safeParse({ secrets: { allowDevFallback: true } }).success).toBe(true);
  });
});

describe('model catalog wiring without a database', () => {
  it('leaves catalog routes unregistered and reports the catalog disabled', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    const missing = await built.app.inject({ url: '/api/v1/models' });
    expect(missing.statusCode).toBe(404);
    const status = (await built.app.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string; description: string }[];
    };
    const catalog = status.components.find((c) => c.id === 'model-catalog');
    const model = status.components.find((c) => c.id === 'model');
    expect(catalog?.state).toBe('disabled');
    expect(model?.state).toBe('disabled');
    expect(model?.description).toContain('Echo fallback');
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('model catalog wiring with database + secrets (PostgreSQL)', () => {
  async function appWithCatalog(): Promise<{
    server: FastifyInstance;
    cookie: (email: string) => Promise<string>;
  }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const schema = `model_wiring_${randomBytes(8).toString('hex')}`;
    const database = { ...fileConfig.database, schema };
    const setup = createPool(database, () => {});
    cleanup.push(async () => {
      try {
        await setup.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await setup.end();
      }
    });
    await migrate(setup, resolve('migrations'), schema);
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    await identity.createUser({
      email: 'admin@example.com',
      displayName: 'Admin',
      password: 'admin-password-1',
      roles: ['tenant_admin']
    });
    // Round 23: mirror the injected subjects into the PG directory the
    // authorization plane inside buildApp reads (the admin-bit collection
    // reads model.manage from these facts).
    await mirrorDirectorySubjects(database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database,
      secrets: { masterKey: TEST_MASTER_KEY }
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const cookie = async (email: string): Promise<string> => {
      const login = await identity.login({
        email,
        password: email.startsWith('admin') ? 'admin-password-1' : 'member-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      return `${config.identity.cookieName}=${login.sessionToken}`;
    };
    return { server: built.app, cookie };
  }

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
      if (Date.now() > deadline)
        throw new Error(`run ${runId} did not settle in time (status ${run.status})`);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
  }

  it('gates every catalog path behind the session guard', async () => {
    const { server } = await appWithCatalog();
    for (const url of [
      '/api/v1/models',
      '/api/v1/model-providers',
      '/api/v1/model-grants',
      '/api/self/v1/models',
      '/api/self/v1/maas/providers',
      '/api/self/v1/runtime/model-preference'
    ]) {
      const response = await server.inject({ url });
      expect(response.statusCode, url).toBe(401);
    }
  });

  it('derives the admin bit from identity roles, not client claims', async () => {
    const { server, cookie } = await appWithCatalog();
    const member = await server.inject({
      method: 'GET',
      url: '/api/self/v1/models',
      headers: { cookie: await cookie('member@example.com') }
    });
    expect(member.statusCode).toBe(200);
    const forbidden = await server.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: { cookie: await cookie('member@example.com') },
      payload: { providerKey: 'sneaky', name: 'Sneaky', baseUrl: 'https://provider.example.com' }
    });
    expect(forbidden.statusCode).toBe(403);
  });

  it('runs a full database-resolved model loop against a loopback provider', async () => {
    // Loopback mock provider: captures the credential on the wire and answers
    // one OpenAI chat completion. No real vendor traffic (per-task boundary).
    const seen: { authorization: string | undefined; model: string | undefined } = {
      authorization: undefined,
      model: undefined
    };
    const upstream = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        seen.authorization = request.headers.authorization;
        try {
          seen.model = (JSON.parse(body) as { model?: string }).model;
        } catch {
          seen.model = undefined;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                message: { role: 'assistant', content: 'db-resolved answer' },
                finish_reason: 'stop'
              }
            ],
            usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
          })
        );
      });
    });
    await new Promise<void>((resolveListen) => upstream.listen(0, '127.0.0.1', resolveListen));
    cleanup.push(
      () => new Promise((resolveClose) => upstream.close(() => resolveClose(undefined)))
    );
    const baseUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;

    const { server, cookie } = await appWithCatalog();
    const adminCookie = await cookie('admin@example.com');
    const providerResponse = await server.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: { cookie: adminCookie },
      payload: {
        providerKey: 'loopback',
        name: 'Loopback',
        baseUrl,
        apiKey: CANARY
      }
    });
    expect(providerResponse.statusCode).toBe(201);
    const provider = (providerResponse.json() as { data: Record<string, unknown> }).data;
    expect(provider['apiKeyPreview']).toBe('sk***78');
    expect(JSON.stringify(provider)).not.toContain(CANARY);

    const modelResponse = await server.inject({
      method: 'POST',
      url: '/api/v1/models',
      headers: { cookie: adminCookie },
      payload: {
        providerId: provider['id'],
        modelId: 'wiring-model',
        upstreamModelId: 'wiring-model-upstream',
        displayName: 'Wiring Model'
      }
    });
    expect(modelResponse.statusCode).toBe(201);

    const submitted = await server.inject({
      method: 'POST',
      url: '/api/v1/runs',
      headers: { cookie: adminCookie },
      payload: { idempotencyKey: 'wiring-loop-0001', prompt: 'hello catalog', tools: [] }
    });
    expect(submitted.statusCode).toBe(202);
    const { run } = submitted.json() as { run: { runId: string } };
    const settled = await waitForRun(server, run.runId, adminCookie);
    expect(settled.status).toBe('succeeded');
    expect(settled.output).toBe('db-resolved answer');

    // The sealed credential reached the provider boundary as a Bearer token —
    // decrypted only inside the adapter call — and the upstream model id came
    // from the database route, not from YAML.
    expect(seen.authorization).toBe(`Bearer ${CANARY}`);
    expect(seen.model).toBe('wiring-model-upstream');
    const detail = await server.inject({
      url: `/api/v1/runs/${run.runId}`,
      headers: { cookie: adminCookie }
    });
    expect(JSON.stringify(detail.json())).not.toContain(CANARY);
  });

  it('keeps catalog routes unregistered when secrets are not configured', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(
      configSchema.parse({ logging: { level: 'silent' }, database: fileConfig.database }),
      { identity }
    );
    cleanup.push(() => built.app.close());
    const login = await identity.login({
      email: 'member@example.com',
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const response = await built.app.inject({
      url: '/api/self/v1/models',
      headers: { cookie: `keeco_session=${login.sessionToken}` }
    });
    expect(response.statusCode).toBe(404);
    const status = (await built.app.inject({ url: '/api/v1/system' })).json() as {
      components: { id: string; state: string }[];
    };
    expect(status.components.find((c) => c.id === 'model-catalog')?.state).toBe('disabled');
  });
});
