import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isEntityId } from '@keeco/ids';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import type { A2AOutboundService, A2ATransportPrincipal } from '@keeco/protocol-a2a';
import { buildApp } from '../apps/api/src/app.js';
// @ts-expect-error untyped plain-JS fixture by design
import { startIndependentPeer as startIndependentPeerUntyped } from './fixtures/protocols/a2a/peer-server.mjs';

/**
 * P25b closeout — the outbound half of the production assembly, end to end
 * over a REAL database: the a2a.manage-gated operator surface approves a
 * peer and seals its credential (ciphertext never returns), and the SAME
 * process then sends a real A2A message through the mounted outbound
 * service to an official-SDK independent peer that enforces the sealed
 * bearer. Revoking the approval kills the next send (no cache to wait out).
 */

interface IndependentPeer {
  url: string;
  cardJson: Record<string, unknown>;
  seen: {
    methods: readonly string[];
    auth: readonly (string | null)[];
    messages: readonly string[];
  };
  close(): Promise<void>;
}

function startIndependentPeer(options?: { bearer?: string | null }): Promise<IndependentPeer> {
  return startIndependentPeerUntyped(options) as Promise<IndependentPeer>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const PEER_ENDPOINTS = [
  { method: 'GET', url: '/api/v1/a2a-peers' },
  { method: 'POST', url: '/api/v1/a2a-peers/approve' },
  { method: 'POST', url: '/api/v1/a2a-peers/update?id=peer-1' },
  { method: 'POST', url: '/api/v1/a2a-peers/revoke?id=peer-1' },
  { method: 'POST', url: '/api/v1/a2a-peers/credentials?id=peer-1' },
  { method: 'POST', url: '/api/v1/a2a-peers/credentials/delete?id=peer-1' }
] as const;

describe('a2a peer management wiring without a database', () => {
  it('leaves the surface unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const endpoint of PEER_ENDPOINTS) {
      const response = await built.app.inject({ method: endpoint.method, url: endpoint.url });
      expect(response.statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('a2a outbound half (PostgreSQL + sealed credentials + independent peer)', () => {
  it('manages approvals and credentials, then sends and revokes for real', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    const runId = randomBytes(4).toString('hex');
    const peerIdUnderTest = `independent-${runId}`;
    let identity: IdentityService;
    let adminId: string;
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      // The injected in-memory identity owns the session; the authorization
      // plane reads PostgreSQL, so the SAME subject id gets a real directory
      // row with tenant_admin (0055 seeds a2a.manage for it).
      identity = new IdentityService({
        store: new InMemoryIdentityStore(),
        tenantId: 'local',
        sessionTtlMs: 8 * 3_600_000,
        rememberMeTtlMs: 30 * 86_400_000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
      });
      const admin = await identity.createUser({
        email: `a2a-peers-${runId}@example.com`,
        displayName: 'A2A Peer Admin',
        password: 'a2a-peers-password-1'
      });
      adminId = admin.id;
      await setup.query(
        `INSERT INTO identity_users (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
         VALUES ($1, 'local', $2, 'A2A Peer Admin', 'active', '[]', '!', now(), now())`,
        [admin.id, `a2a-peers-${runId}@example.com`]
      );
      await setup.query(
        `INSERT INTO identity_user_roles (user_id, role_id)
         SELECT $1, r.id FROM identity_roles r WHERE r.code = 'tenant_admin'`,
        [admin.id]
      );
    } finally {
      await setup.end();
    }
    cleanup.push(async () => {
      const drop = createPool(fileConfig.database!, () => {});
      try {
        await drop.query(`DELETE FROM identity_user_roles WHERE user_id = $1`, [adminId]);
        await drop.query(`DELETE FROM identity_users WHERE id = $1`, [adminId]);
        await drop.query(
          `DELETE FROM a2a_peer_credentials WHERE peer_id = $1 AND tenant_id = 'local'`,
          [peerIdUnderTest]
        );
        await drop.query(
          `DELETE FROM a2a_approved_peers WHERE peer_id = $1 AND tenant_id = 'local'`,
          [peerIdUnderTest]
        );
      } finally {
        await drop.end();
      }
    });

    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    const login = await identity.login({
      email: `a2a-peers-${runId}@example.com`,
      password: 'a2a-peers-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;

    const denied = await built.app.inject({ url: '/api/v1/a2a-peers' });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().error.code).toBe('E100002');

    const empty = await built.app.inject({ url: '/api/v1/a2a-peers', headers: { cookie } });
    expect(empty.statusCode).toBe(200);
    expect(
      (empty.json().data as { peerId: string }[]).some((entry) => entry.peerId === peerIdUnderTest)
    ).toBe(false);

    // The independent official-SDK peer, enforcing the sealed bearer.
    const peerBearer = `Bearer a2a-peer-token-${runId}`;
    const peer = await startIndependentPeer({ bearer: peerBearer });
    cleanup.push(() => peer.close());
    const peerId = peerIdUnderTest;

    const approvePayload = {
      peerId,
      baseUrl: peer.url,
      cardJson: peer.cardJson,
      cardVersion: 'independent-1'
    };
    const approved = await built.app.inject({
      method: 'POST',
      url: '/api/v1/a2a-peers/approve',
      headers: { cookie },
      payload: approvePayload
    });
    expect(approved.statusCode).toBe(201);
    expect(approved.json().revision).toBe(1);
    expect(approved.json().live).toBe(true);

    // Same-facts re-approval is idempotent: same revision, no bump.
    const reapproved = await built.app.inject({
      method: 'POST',
      url: '/api/v1/a2a-peers/approve',
      headers: { cookie },
      payload: approvePayload
    });
    expect(reapproved.statusCode).toBe(201);
    expect(reapproved.json().revision).toBe(1);

    // Sealing the credential returns metadata only — never the header value.
    const sealed = await built.app.inject({
      method: 'POST',
      url: `/api/v1/a2a-peers/credentials?id=${peerId}`,
      headers: { cookie },
      payload: { headers: { authorization: peerBearer } }
    });
    expect(sealed.statusCode).toBe(201);
    const sealedBody = sealed.json();
    expect(isEntityId(sealedBody.credentialRef)).toBe(true);
    expect(sealedBody.origin).toBe(new URL(peer.url).origin);
    expect(JSON.stringify(sealedBody)).not.toContain(peerBearer);

    const outbound = built.runtime.context.a2aProtocol.outbound;
    if (!(outbound instanceof Object)) throw new Error('outbound half is not mounted');
    const principal: A2ATransportPrincipal = {
      kind: 'user',
      id: adminId,
      tenantId: 'local',
      workspaceId: 'default',
      authenticatedBy: 'http-session'
    };
    const service: A2AOutboundService = outbound;

    // The real send: unseal -> pinned origin -> official client -> peer.
    const sent = await service.send({
      peerId,
      principal,
      messageId: `e2e-${runId}`,
      text: 'hello from the sealed outbound half'
    });
    // The independent peer completes tasks instantly: a settled task (not
    // unknown, not a refusal) is the proof the sealed credential traveled.
    expect(sent.outcome).toBe('task');
    expect(peer.seen.messages).toContain(`e2e-${runId}`);
    expect(peer.seen.auth).toContain(peerBearer);

    // Revocation is immediate: the next send is refused before any wire.
    const revoked = await built.app.inject({
      method: 'POST',
      url: `/api/v1/a2a-peers/revoke?id=${peerId}`,
      headers: { cookie }
    });
    expect(revoked.statusCode).toBe(200);
    await expect(
      service.send({
        peerId,
        principal,
        messageId: `e2e-after-revoke-${runId}`,
        text: 'must not travel'
      })
    ).rejects.toThrow();
    expect(peer.seen.messages).not.toContain(`e2e-after-revoke-${runId}`);
  });
});
