import Fastify from 'fastify';
import { afterEach, expect, it, vi } from 'vitest';
import { registerA2APeersRoutes } from '../apps/api/src/a2a-peers.js';
import type { A2APeerApprovalRecord } from '@keeco/protocol-a2a';

/**
 * The peer approval / sealed credential surface owns records under the
 * deployment scope. A caller authenticated in a different tenant must not
 * reach them even when it holds a2a.manage there; the tenant check runs before
 * the permission judgment. Exercised without a database: the store and
 * authorization boundary are stubs, only the route gate is under test.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const record: A2APeerApprovalRecord = {
  tenantId: 'local',
  workspaceId: 'default',
  peerId: 'peer-1',
  baseUrl: 'https://peer.example',
  cardJson: {},
  cardVersion: 'v1',
  credentialRef: null,
  revision: 1,
  enabled: true,
  revokedAt: null,
  approvedBy: 'user-1',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z')
} as A2APeerApprovalRecord;

function build(options: { actorTenant: string; authorize: () => Promise<boolean> }) {
  const app = Fastify({ logger: false });
  cleanup.push(() => app.close());
  const listPeerApprovals = vi.fn(async () => [record]);
  registerA2APeersRoutes(app, {
    peerApprovals: { listPeerApprovals } as never,
    credentials: { configure: vi.fn(), revoke: vi.fn() } as never,
    scope: { tenantId: 'local', workspaceId: 'default' },
    authorize: options.authorize,
    resolveActor: () => ({ tenantId: options.actorTenant, userId: 'user-1' })
  });
  return { app, listPeerApprovals };
}

it('rejects a caller authenticated in a foreign tenant before touching the store', async () => {
  const authorize = vi.fn(async () => true);
  const { app, listPeerApprovals } = build({ actorTenant: 'other-tenant', authorize });
  const response = await app.inject({ method: 'GET', url: '/api/v1/a2a-peers' });
  expect(response.statusCode).toBe(403);
  expect(response.json().code).toBe('a2a_scope_tenant_mismatch');
  expect(listPeerApprovals).not.toHaveBeenCalled();
  expect(authorize).not.toHaveBeenCalled();
});

it('allows a caller in the deployment tenant that holds a2a.manage', async () => {
  const { app, listPeerApprovals } = build({ actorTenant: 'local', authorize: async () => true });
  const response = await app.inject({ method: 'GET', url: '/api/v1/a2a-peers' });
  expect(response.statusCode).toBe(200);
  expect(listPeerApprovals).toHaveBeenCalledOnce();
});

it('still refuses a same-tenant caller without a2a.manage', async () => {
  const { app } = build({ actorTenant: 'local', authorize: async () => false });
  const response = await app.inject({ method: 'GET', url: '/api/v1/a2a-peers' });
  expect(response.statusCode).toBe(403);
  expect(response.json().code).toBe('a2a_manage_required');
});
