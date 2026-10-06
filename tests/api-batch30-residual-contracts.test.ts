import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, PgIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 30 contract: all 44 residual.ts endpoints that were still
 * implemented-unverified after batch 29. Every one serves its real wire
 * contract: empty-true projections where the backing plane is not composed
 * without interpreting empty results as migrated business functionality;
 * unimplemented commands explicitly fail and protected writes require permission.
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
    // Historical resource writers are retired; malformed bodies must not
    // revive the old resource authority or hide the Session migration code.
    url: '/api/self/v1/collaboration-resources/reconcile',
    status: 410,
    body: {
      error: {
        code: 'use_session_resources',
        message: expect.any(String),
        requestId: expect.any(String)
      }
    }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaboration-runs/delete',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  {
    method: 'GET',
    url: '/api/self/v1/collaboration-runs/plugins',
    status: 400,
    body: {
      error: {
        code: 'invalid_query',
        message: expect.any(String),
        requestId: expect.any(String)
      }
    }
  },
  {
    method: 'POST',
    url: '/api/self/v1/collaboration-runs/plugins/revisions',
    status: 400,
    body: {
      error: {
        code: 'invalid_request',
        message: expect.any(String),
        requestId: expect.any(String)
      }
    }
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
    payload: { goal: 'Start independently', requestKey: 'entry-contract', modelPreference: 'auto' },
    body: { context: [], scene: 'general', reason: '关联事项识别尚未迁移；独立发起协作。' }
  },
  {
    method: 'POST',
    url: '/api/v1/entry/resolve',
    status: 200,
    payload: {
      goal: 'Start independently',
      requestKey: 'entry-canonical',
      modelPreference: 'auto'
    },
    body: { context: [], scene: 'general', reason: '关联事项识别尚未迁移；独立发起协作。' }
  },
  // external identities + maas mirrors
  { method: 'GET', url: '/api/self/v1/external-identities', status: 200, body: { data: [] } },
  {
    method: 'POST',
    url: '/api/self/v1/external-identities/delete',
    status: 404,
    body: { error: { code: 'not_found', message: expect.any(String) } },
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
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  {
    method: 'POST',
    url: '/api/self/v1/matter-relations',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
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
    // Migrated from the honest 503 to a real persisted create: an empty body
    // now fails strict validation instead of answering unavailability.
    method: 'POST',
    url: '/api/self/v1/aaas/requests',
    status: 400,
    body: {
      error: { code: 'invalid_request', message: 'A title and description are required.' }
    }
  },
  {
    method: 'POST',
    url: '/api/self/v1/channel-bindings/issue',
    status: 503,
    body: { error: { code: 'channel_binding_unavailable', message: expect.any(String) } }
  },
  // gateway security policy
  {
    method: 'GET',
    url: '/api/v1/gateway/security-policy',
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
  },
  {
    method: 'POST',
    url: '/api/v1/gateway/security-policy/upsert',
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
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
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
  },
  {
    method: 'POST',
    url: '/api/v1/org/sync/apply',
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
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
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  { method: 'GET', url: '/api/v1/settings/email-domains', status: 200, body: { domains: [] } },
  {
    method: 'POST',
    url: '/api/v1/settings/email-domains/upsert',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  // skill imports
  {
    method: 'POST',
    url: '/api/v1/skill-imports',
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
  },
  {
    method: 'GET',
    url: '/api/v1/skill-imports/markets',
    status: 200,
    body: {
      data: [
        {
          id: 'github',
          displayName: 'GitHub SKILL.md',
          supportsSearch: false,
          homepage: 'https://github.com'
        }
      ]
    }
  },
  {
    method: 'POST',
    url: '/api/v1/skill-imports/preview',
    status: 403,
    body: { error: { code: 'forbidden', message: expect.any(String) } }
  },
  {
    method: 'POST',
    url: '/api/v1/skill-imports/search',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  // usage
  {
    method: 'POST',
    url: '/api/v1/usage/exports',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
  },
  { method: 'GET', url: '/api/v1/usage/exports/detail', status: 200, body: { export: null } },
  { method: 'GET', url: '/api/v1/usage/health', status: 200, body: { healthy: true, lag: 0 } },
  {
    method: 'POST',
    url: '/api/v1/usage/recalculations',
    status: 501,
    body: { error: { code: 'business_operation_not_implemented', message: expect.any(String) } }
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
  {
    method: 'POST',
    url: '/api/runtime/v1/human-tasks/decisions',
    status: 503,
    body: { error: { code: 'workflow_runtime_unavailable', message: expect.any(String) } }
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
    const identityPool = createPool(fileConfig.database, () => {});
    cleanup.push(() => identityPool.end());
    const email = `member-${randomUUID()}@example.test`;
    const identity = new IdentityService({
      store: new PgIdentityStore(identityPool),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email,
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
      email,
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
