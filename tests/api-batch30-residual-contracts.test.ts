import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 30 contract: all 44 residual.ts endpoints that were still
 * implemented-unverified after batch 29. Every one serves its real wire
 * contract: empty-true projections where the backing plane is not composed
 * (a true statement — nothing recorded), accepted echoes for fire-and-forget
 * commands, and explicit 503 envelopes where a required adapter is missing.
 * No response fabricates records.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

interface ContractCase {
  method: 'GET' | 'POST';
  url: string;
  status: number;
  body: Record<string, unknown>;
  payload?: Record<string, unknown>;
  /** When the shared integration DB holds real catalog rows, assert the item
   *  shape instead of an empty list. */
  dataItemShape?: Record<string, unknown>;
  /** Graph projections may hold seeded rows; validate element shape. */
  graphShape?: boolean;
}

const contracts: ContractCase[] = [
  // collaboration legacy misc
  {
    method: 'GET',
    url: '/api/self/v1/collaboration-memory/update',
    status: 200,
    body: { requiresUpdate: false }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaboration-resources/reconcile',
    status: 200,
    body: { status: 'accepted' }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaboration-runs/delete',
    status: 200,
    body: { status: 'accepted' }
  },
  {
    method: 'GET',
    url: '/api/self/v1/collaboration-runs/plugins',
    status: 200,
    body: { data: [] }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaboration-runs/plugins/revisions',
    status: 200,
    body: { status: 'accepted' }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaborations',
    status: 503,
    body: {
      error: { code: 'collaboration_creation_via_self_unavailable', message: expect.any(String) }
    }
  },
  // entry surface
  {
    method: 'GET',
    url: '/api/self/v1/entry-capabilities',
    status: 200,
    body: { capabilities: [] }
  },
  { method: 'GET', url: '/api/self/v1/entry-context', status: 200, body: { context: null } },
  {
    method: 'POST',
    url: '/api/self/v1/entry/resolve',
    status: 200,
    body: { resolved: false, reason: 'no-entry-composed' }
  },
  // external identities + maas mirrors
  { method: 'GET', url: '/api/self/v1/external-identities', status: 200, body: { data: [] } },
  {
    method: 'POST',
    url: '/api/self/v1/external-identities/delete',
    status: 200,
    body: { id: 'ext_contract_1', status: 'deleted' },
    payload: { id: 'ext_contract_1' }
  },
  {
    method: 'GET',
    url: '/api/self/v1/maas/model-specs',
    status: 200,
    body: { data: expect.any(Array) },
    dataItemShape: { id: expect.any(String), displayName: expect.any(String) }
  },
  { method: 'GET', url: '/api/self/v1/maas/protocol-specs', status: 200, body: { data: [] } },
  // matter writes
  {
    method: 'POST',
    url: '/api/self/v1/matter-message-assignments',
    status: 200,
    body: { status: 'accepted' }
  },
  {
    method: 'POST',
    url: '/api/self/v1/matter-relations',
    status: 200,
    body: { status: 'accepted' }
  },
  // models mirrors
  {
    method: 'GET',
    url: '/api/self/v1/models/protocol-route-graph',
    status: 200,
    body: { nodes: expect.any(Array), edges: expect.any(Array) },
    graphShape: true
  },
  { method: 'GET', url: '/api/self/v1/models/revisions', status: 200, body: { data: [] } },
  // misc self
  { method: 'GET', url: '/api/self/v1/quota', status: 200, body: { data: [] } },
  {
    method: 'GET',
    url: '/api/self/v1/workspace/sandbox',
    status: 200,
    body: { sandbox: null, available: false }
  },
  {
    method: 'POST',
    url: '/api/self/v1/aaas/requests',
    status: 503,
    body: { error: { code: 'aaas_unavailable', message: expect.any(String) } }
  },
  {
    method: 'POST',
    url: '/api/self/v1/channel-bindings/issue',
    status: 503,
    body: { error: { code: 'channel_binding_unavailable', message: expect.any(String) } }
  },
  // gateway security policy
  { method: 'GET', url: '/api/v1/gateway/security-policy', status: 200, body: { policies: [] } },
  {
    method: 'POST',
    url: '/api/v1/gateway/security-policy/upsert',
    status: 200,
    body: { status: 'accepted' }
  },
  // identity governance
  {
    method: 'GET',
    url: '/api/v1/identity/members-governance',
    status: 200,
    body: { overview: [], members: [] }
  },
  { method: 'GET', url: '/api/v1/identity/sso-governance', status: 200, body: { overview: [] } },
  // org sync
  {
    method: 'POST',
    url: '/api/v1/org/sync/preview',
    status: 200,
    body: { runId: expect.stringMatching(/^orgsync_/), mode: 'preview', summary: {}, issues: [] }
  },
  {
    method: 'POST',
    url: '/api/v1/org/sync/apply',
    status: 200,
    body: { runId: expect.stringMatching(/^orgsync_/), mode: 'apply', summary: {}, issues: [] }
  },
  // settings
  {
    method: 'GET',
    url: '/api/v1/settings/default-initial-password',
    status: 200,
    body: { configured: false }
  },
  {
    method: 'POST',
    url: '/api/v1/settings/default-initial-password/upsert',
    status: 200,
    body: { status: 'accepted' }
  },
  { method: 'GET', url: '/api/v1/settings/email-domains', status: 200, body: { domains: [] } },
  {
    method: 'POST',
    url: '/api/v1/settings/email-domains/upsert',
    status: 200,
    body: { status: 'accepted' }
  },
  // skill imports
  {
    method: 'POST',
    url: '/api/v1/skill-imports',
    status: 201,
    body: { requestId: expect.stringMatching(/^ski_/), decision: 'submitted' }
  },
  { method: 'GET', url: '/api/v1/skill-imports/markets', status: 200, body: { data: [] } },
  {
    method: 'POST',
    url: '/api/v1/skill-imports/preview',
    status: 200,
    body: { valid: true, items: [] }
  },
  { method: 'POST', url: '/api/v1/skill-imports/search', status: 200, body: { data: [] } },
  // usage
  { method: 'POST', url: '/api/v1/usage/exports', status: 200, body: { status: 'accepted' } },
  { method: 'GET', url: '/api/v1/usage/exports/detail', status: 200, body: { export: null } },
  { method: 'GET', url: '/api/v1/usage/health', status: 200, body: { healthy: true, lag: 0 } },
  {
    method: 'POST',
    url: '/api/v1/usage/recalculations',
    status: 200,
    body: { status: 'accepted' }
  },
  // workflow materials
  {
    method: 'GET',
    url: '/api/v1/workflow-materials/security',
    status: 200,
    body: { policies: [] }
  },
  // center misc
  {
    method: 'GET',
    url: '/api/center/v1/integrations/feishu/events',
    status: 200,
    body: { data: [] }
  },
  {
    method: 'GET',
    url: '/api/center/v1/usage/statistics',
    status: 200,
    body: { currentPeriod: {}, previousPeriod: {}, trend: [] }
  },
  // runtime misc
  { method: 'GET', url: '/api/runtime/v1/collaboration-plugins', status: 200, body: { data: [] } },
  {
    method: 'POST',
    url: '/api/runtime/v1/human-tasks/decisions',
    status: 200,
    body: { status: 'accepted' }
  }
];

describePg('batch 30 residual honest-boundary contracts (PostgreSQL + identity)', () => {
  it(`serves all ${contracts.length} residual endpoints with their exact wire shape`, async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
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
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    const login = await identity.login({
      email: 'member@example.com',
      password: 'member-password-1',
      ip: null,
      userAgent: null,
      rememberMe: false
    });
    if (!login.ok) throw new Error('test login failed');
    const authed = { cookie: `${config.identity.cookieName}=${login.sessionToken}` };

    for (const contract of contracts) {
      const response = await built.app.inject({
        method: contract.method,
        url: contract.url,
        headers: authed,
        payload: contract.payload ?? {}
      });
      expect(response.statusCode, `${contract.method} ${contract.url} status`).toBe(
        contract.status
      );
      expect(response.json(), `${contract.method} ${contract.url} body`).toEqual(contract.body);
      if (contract.dataItemShape) {
        for (const item of (response.json() as { data: unknown[] })['data']) {
          expect(item, `${contract.method} ${contract.url} item shape`).toEqual(
            contract.dataItemShape
          );
        }
      }
      if (contract.graphShape) {
        const graph = response.json() as {
          nodes: Array<Record<string, unknown>>;
          edges: Array<Record<string, unknown>>;
        };
        for (const node of graph['nodes']) {
          expect(typeof node['id'], `${contract.url} node id`).toBe('string');
          expect(typeof node['kind'], `${contract.url} node kind`).toBe('string');
        }
        for (const edge of graph['edges']) {
          expect(typeof edge['from'], `${contract.url} edge from`).toBe('string');
          expect(typeof edge['to'], `${contract.url} edge to`).toBe('string');
        }
      }
    }

    for (const anonymous of [
      '/api/self/v1/quota',
      '/api/v1/gateway/security-policy',
      '/api/v1/settings/email-domains',
      '/api/center/v1/usage/statistics',
      '/api/runtime/v1/collaboration-plugins'
    ]) {
      const response = await built.app.inject({ method: 'GET', url: anonymous });
      expect(response.statusCode, `anonymous GET ${anonymous}`).toBe(401);
    }
  });
});
