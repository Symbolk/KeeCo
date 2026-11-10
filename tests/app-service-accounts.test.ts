import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  IdentityAuthorizationService,
  InMemoryIdentityAuditLog,
  InMemoryIdentityStore,
  InMemoryRoleDirectoryStore,
  InMemoryServiceAccountStore,
  MemoryIdentityTransactor,
  ServiceAccountService,
  type AuthorizationActor
} from '@keeco/identity';
import {
  GatewayKeyService,
  GovernedGatewayKeyService,
  InMemoryGatewayApiKeyStore,
  InMemoryGatewayKeyAuditLog,
  InMemoryGatewayKeyTransactor,
  InMemoryGovernedKeyStore
} from '@keeco/model-gateway';
import { createIdentityPermissionPort } from '../apps/api/src/identity-authorization.js';
import { registerServiceAccountRoutes } from '../apps/api/src/service-accounts.js';

/**
 * P01c C5: the six legacy tenant service-account routes over the REAL C1/C2
 * services (memory backends), asserting the legacy wire contract — paths,
 * status codes, problem codes and DTO field names — including the legacy
 * Go-marshaled overview metric keys (Key/Label/Value/Detail/Tone) and the
 * governed-key scope jsonb expanding back to the legacy arrays.
 */

const FIXED_NOW = new Date('2026-09-19T00:00:00Z');
const TENANT = 'tenant-a';
const MANAGER: AuthorizationActor = { userId: 'manager', tenantId: TENANT };
const PLAIN: AuthorizationActor = { userId: 'plain', tenantId: TENANT };

const upsertBody = {
  name: 'CI Bot',
  description: 'deploy pipeline',
  scopes: ['models.read', 'models.generate'],
  endpointScope: ['/v1/*'],
  modelScope: ['gpt-x'],
  workspaceScope: [],
  ipAllowlist: []
};

function makeWorld() {
  const users = new InMemoryIdentityStore();
  const directory = new InMemoryRoleDirectoryStore(users, () => FIXED_NOW);
  const transactor = new MemoryIdentityTransactor();
  const audit = new InMemoryIdentityAuditLog();
  const service = new IdentityAuthorizationService({
    users,
    directory,
    transactor,
    audit,
    now: () => FIXED_NOW
  });
  directory.defineTenantStatus(TENANT, 'active');
  users.createUser({
    id: 'manager',
    tenantId: TENANT,
    email: 'manager@example.com',
    displayName: 'Manager',
    roles: ['api_admin'],
    passwordHash: 'test-hash'
  });
  users.createUser({
    id: 'plain',
    tenantId: TENANT,
    email: 'plain@example.com',
    displayName: 'Plain',
    roles: ['member'],
    passwordHash: 'test-hash'
  });

  const accountStore = new InMemoryServiceAccountStore(users);
  const accounts = new ServiceAccountService({
    store: accountStore,
    authorization: service,
    transactor,
    audit,
    now: () => FIXED_NOW
  });

  const keysStore = new InMemoryGatewayApiKeyStore();
  const keys = new GatewayKeyService(keysStore, {
    now: () => FIXED_NOW,
    accounts: {
      isAccountActive: async (tenantId, serviceAccountId) =>
        (await accountStore.get(tenantId, serviceAccountId))?.status === 'active'
    }
  });
  const keyAudit = new InMemoryGatewayKeyAuditLog();
  const governed = new GovernedGatewayKeyService({
    store: new InMemoryGovernedKeyStore(keysStore),
    accounts: accounts.authority,
    permissions: createIdentityPermissionPort(service),
    transactor: new InMemoryGatewayKeyTransactor(keysStore, keyAudit),
    audit: keyAudit,
    now: () => FIXED_NOW
  });

  return { service, accounts, accountStore, keysStore, keys, governed, keyAudit };
}

function makeApp(
  world: ReturnType<typeof makeWorld>,
  actor: AuthorizationActor | null
): ReturnType<typeof Fastify> {
  const app = Fastify();
  registerServiceAccountRoutes(app, {
    accounts: world.accounts,
    governed: world.governed,
    keys: world.keys,
    authorization: world.service,
    resolveActor: () => actor
  });
  return app;
}

async function createAccount(
  app: ReturnType<typeof Fastify>,
  body: Record<string, unknown> = upsertBody
): Promise<Record<string, unknown>> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/service-accounts',
    payload: body
  });
  expect(response.statusCode).toBe(201);
  return response.json();
}

async function createGovernedKey(
  app: ReturnType<typeof Fastify>,
  accountId: string,
  body: Record<string, unknown> = {}
): Promise<{ key: Record<string, unknown>; token: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/service-accounts/api-keys?id=${accountId}`,
    payload: body
  });
  expect(response.statusCode).toBe(201);
  return response.json();
}

describe('service-account routes: gates', () => {
  it('answers 401 authentication_required without a principal and 403 api_manage_required for a member', async () => {
    const world = makeWorld();
    for (const [actor, status, code] of [
      [null, 401, 'authentication_required'],
      [PLAIN, 403, 'api_manage_required']
    ] as const) {
      const app = makeApp(world, actor);
      try {
        const response = await app.inject({
          method: 'GET',
          url: '/api/v1/service-accounts/governance'
        });
        expect(response.statusCode).toBe(status);
        const body = response.json();
        expect(body.code).toBe(code);
        expect(body.status).toBe(status);
        expect(body.requestId).toBeTypeOf('string');
      } finally {
        await app.close();
      }
    }
    // Nothing leaked: no account rows, no keys, no audit.
    expect(await world.keysStore.list(TENANT)).toHaveLength(0);
    expect(world.keyAudit.entries).toHaveLength(0);
  });
});

describe('service-account routes: account contract', () => {
  it('creates with the legacy DTO, defaults the owner to the manager, and ignores body tenant', async () => {
    const app = makeApp(makeWorld(), MANAGER);
    try {
      const account = await createAccount(app, { ...upsertBody, tenantId: 'attacker-tenant' });
      expect(account).toMatchObject({
        tenantId: TENANT,
        ownerUserId: 'manager',
        name: 'CI Bot',
        description: 'deploy pipeline',
        status: 'active'
      });
      expect(account['scopes']).toEqual(['models.read', 'models.generate']);
      expect(account['endpointScope']).toEqual(['/v1/*']);
      expect(account['modelScope']).toEqual(['gpt-x']);
      expect(account['workspaceScope']).toEqual([]);
      expect(account['ipAllowlist']).toEqual([]);
      expect(account['createdAt']).toBeTypeOf('string'); // store-stamped, DB-clock parity
    } finally {
      await app.close();
    }
  });

  it('updates by ?id= with 200 and maps unknown ids to 404 gateway_api_key_not_found', async () => {
    const app = makeApp(makeWorld(), MANAGER);
    try {
      const account = await createAccount(app);
      const updated = await app.inject({
        method: 'POST',
        url: `/api/v1/service-accounts/update?id=${account['id']}`,
        payload: { ...upsertBody, status: 'disabled' }
      });
      expect(updated.statusCode).toBe(200);
      expect(updated.json()).toMatchObject({ id: account['id'], status: 'disabled' });

      const missing = await app.inject({
        method: 'POST',
        url: '/api/v1/service-accounts/update?id=ghost0000000',
        payload: upsertBody
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe('gateway_api_key_not_found');

      const blank = await app.inject({
        method: 'POST',
        url: '/api/v1/service-accounts',
        payload: { ...upsertBody, name: '   ' }
      });
      expect(blank.statusCode).toBe(400);
      expect(blank.json().code).toBe('invalid_gateway_api_key_request');
    } finally {
      await app.close();
    }
  });
});

describe('service-account routes: governed key contract', () => {
  it('mints a subset key with 201 {key, token} that authenticates immediately', async () => {
    const world = makeWorld();
    const app = makeApp(world, MANAGER);
    try {
      const account = await createAccount(app);
      const { key, token } = await createGovernedKey(app, String(account['id']), {
        name: 'deploy',
        purpose: 'coding_agent',
        scopes: ['models.read']
      });
      expect(key).toMatchObject({
        tenantId: TENANT,
        userId: 'manager', // attribution: grant owner, not a second subject
        serviceAccountId: account['id'],
        name: 'deploy',
        purpose: 'coding_agent',
        status: 'active',
        scopes: ['models.read'],
        endpointScope: ['/v1/*'], // empty request dimension inherits
        modelScope: ['gpt-x'],
        ipAllowlist: []
      });
      expect(String(token).startsWith('lkdg_')).toBe(true);
      const view = await world.keys.verify(token);
      expect(view.serviceAccountId).toBe(account['id']);
    } finally {
      await app.close();
    }
  });

  it('rejects scope supersets with 403 gateway_api_key_forbidden and unknown accounts with 404', async () => {
    const app = makeApp(makeWorld(), MANAGER);
    try {
      const account = await createAccount(app);
      const forbidden = await app.inject({
        method: 'POST',
        url: `/api/v1/service-accounts/api-keys?id=${account['id']}`,
        payload: { name: 'x', scopes: ['admin'] }
      });
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json().code).toBe('gateway_api_key_forbidden');

      const missing = await app.inject({
        method: 'POST',
        url: '/api/v1/service-accounts/api-keys?id=ghost0000000',
        payload: { name: 'x' }
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe('gateway_api_key_not_found');
    } finally {
      await app.close();
    }
  });

  it('rotates with a 2h overlap: both tokens valid, >720h rejected before lookup', async () => {
    const world = makeWorld();
    const app = makeApp(world, MANAGER);
    try {
      const account = await createAccount(app);
      const first = await createGovernedKey(app, String(account['id']), { name: 'k' });

      const rotated = await app.inject({
        method: 'POST',
        url: `/api/v1/service-accounts/api-keys/rotate?id=${first.key['id']}`,
        payload: { overlapHours: 2, reason: 'monthly' }
      });
      expect(rotated.statusCode).toBe(201);
      const body = rotated.json();
      expect(body.key).toMatchObject({ name: 'Rotated API Key', purpose: 'general' });

      // Overlap window at the fixed clock: both tokens authenticate.
      await expect(world.keys.verify(first.token)).resolves.toMatchObject({ id: first.key['id'] });
      await expect(world.keys.verify(body.token)).resolves.toMatchObject({ id: body.key.id });

      // The legacy handler validates hours BEFORE the lookup: even a
      // nonexistent key id fails with invalid-request, not not-found.
      const tooBig = await app.inject({
        method: 'POST',
        url: '/api/v1/service-accounts/api-keys/rotate?id=gk_missing',
        payload: { overlapHours: 721 }
      });
      expect(tooBig.statusCode).toBe(400);
      expect(tooBig.json().code).toBe('invalid_gateway_api_key_request');

      const missing = await app.inject({
        method: 'POST',
        url: '/api/v1/service-accounts/api-keys/rotate?id=gk_missing',
        payload: {}
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe('gateway_api_key_not_found');
    } finally {
      await app.close();
    }
  });

  it('deletes with 200 and the revoked key stops authenticating; repeat is 404', async () => {
    const world = makeWorld();
    const app = makeApp(world, MANAGER);
    try {
      const account = await createAccount(app);
      const { key, token } = await createGovernedKey(app, String(account['id']), { name: 'k' });

      const deleted = await app.inject({
        method: 'POST',
        url: `/api/v1/service-accounts/api-keys/delete?id=${key['id']}`
      });
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toMatchObject({ id: key['id'], status: 'revoked' });
      await expect(world.keys.verify(token)).rejects.toMatchObject({ code: 'gateway_key_revoked' });

      const repeat = await app.inject({
        method: 'POST',
        url: `/api/v1/service-accounts/api-keys/delete?id=${key['id']}`
      });
      expect(repeat.statusCode).toBe(404);
      expect(repeat.json().code).toBe('gateway_api_key_not_found');
    } finally {
      await app.close();
    }
  });
});

describe('service-account routes: governance view', () => {
  it('returns real counts and the exact legacy DTO shape', async () => {
    const world = makeWorld();
    const app = makeApp(world, MANAGER);
    try {
      const account = await createAccount(app);
      await createGovernedKey(app, String(account['id']), {
        name: 'governed',
        scopes: ['models.read']
      });
      await world.keys.create({ tenantId: TENANT, userId: 'plain', name: 'personal' });

      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/service-accounts/governance'
      });
      expect(response.statusCode).toBe(200);
      const body = response.json();

      // Overview metrics carry the legacy Go-marshaled field names.
      expect(body.overview).toEqual([
        {
          Key: 'service_accounts',
          Label: '服务账号',
          Value: 1,
          Detail: '租户机器身份',
          Tone: 'blue'
        },
        { Key: 'api_keys', Label: 'API Key', Value: 2, Detail: '个人与服务账号 Key', Tone: 'blue' },
        { Key: 'active_keys', Label: '有效 Key', Value: 2, Detail: '当前有效', Tone: 'green' },
        { Key: 'expiring_keys', Label: '即将过期', Value: 0, Detail: '30 天内到期', Tone: 'orange' }
      ]);
      expect(body.serviceAccounts).toHaveLength(1);
      expect(body.serviceAccounts[0]).toMatchObject({ id: account['id'], name: 'CI Bot' });
      expect(body.risks).toEqual([]);
      expect(body.generatedAt).toBeTypeOf('string');

      const governedKey = body.keys.find((key: Record<string, unknown>) => key.serviceAccountId);
      expect(governedKey).toMatchObject({
        serviceAccountId: account['id'],
        scopes: ['models.read'],
        endpointScope: ['/v1/*'],
        modelScope: ['gpt-x'],
        workspaceScope: [],
        ipAllowlist: []
      });
      const personal = body.keys.find((key: Record<string, unknown>) => !key.serviceAccountId);
      expect(personal).toMatchObject({ userId: 'plain' });
      expect(personal).not.toHaveProperty('serviceAccountId');
      expect(personal['scopes']).toEqual([]);
    } finally {
      await app.close();
    }
  });
});
