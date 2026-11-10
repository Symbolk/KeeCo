import Fastify from 'fastify';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { registerLocalHostAuth, LocalBootstrapProofs } from '../apps/api/src/local-host-auth.js';
import { openTestLocalOwner } from './helpers/local-owner.js';

it.each(['expiry', 'revoked', 'inactive-owner', 'foreign-token'])(
  'recovers only ordinary local owner session expiry: %s',
  async (scenario) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-owner-recovery-'));
    const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
    const app = Fastify();
    try {
      const owners = await openTestLocalOwner(db);
      const original = await owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
      await db.query("UPDATE host_access_sessions SET expires_at='2000-01-01T00:00:00.000Z'");
      if (scenario === 'revoked')
        await db.query('UPDATE host_access_sessions SET revoked_at=?', [new Date().toISOString()]);
      if (scenario === 'inactive-owner')
        await db.query("UPDATE identity_users SET status='suspended'");
      const token = scenario === 'foreign-token' ? 'foreign-access-token' : original.token;
      expect(await owners.resolve(token)).toBeNull();
      const bootstrapProofs = new LocalBootstrapProofs();
      registerLocalHostAuth(app, {
        bootstrapProofs,
        host: '127.0.0.1',
        origin: 'http://127.0.0.1:4310',
        owners,
        cookie: { name: 'isolated_recovery', secure: false }
      });
      if (scenario === 'expiry') {
        const refused = await app.inject({
          method: 'POST',
          url: '/api/v1/auth/local-default',
          headers: {
            host: '127.0.0.1:4310',
            origin: 'http://127.0.0.1:4310',
            'x-keeco-local-bootstrap': '1',
            cookie: `isolated_recovery=${token}`
          }
        });
        expect(refused.statusCode).toBe(403);
        expect(refused.headers['set-cookie']).toBeUndefined();
      }
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/local-host',
        payload: {},
        headers: {
          host: '127.0.0.1:4310',
          origin: 'http://127.0.0.1:4310',
          'x-keeco-local-bootstrap': '1',
          'x-keeco-local-proof': bootstrapProofs.issue(),
          cookie: `isolated_recovery=${token}`
        }
      });
      if (scenario === 'expiry') {
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json()).toMatchObject({
          kind: 'local-owner',
          ownerId: original.owner.ownerId
        });
        expect(response.json()).not.toHaveProperty('accountId');
        const header = response.headers['set-cookie'];
        const renewed = (Array.isArray(header) ? header[0]! : header!)
          .split(';')[0]!
          .split('=')[1]!;
        expect(renewed).not.toBe(original.token);
        expect((await owners.resolve(renewed))?.owner.ownerId).toBe(original.owner.ownerId);
      } else {
        expect(response.statusCode, response.body).toBe(401);
        expect(response.headers['set-cookie']).toBeUndefined();
      }
      expect(await owners.resolve(original.token)).toBeNull();
      expect((await db.query('SELECT COUNT(*) AS n FROM identity_accounts')).rows[0]?.n).toBe(0);
      expect((await db.query('SELECT COUNT(*) AS n FROM host_owners')).rows[0]?.n).toBe(1);
    } finally {
      await app.close();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('discards unused proofs on restart and on expiry without an HTTP exchange', () => {
  vi.useFakeTimers();
  try {
    const running = new LocalBootstrapProofs();
    const previous = running.issue();
    expect(new LocalBootstrapProofs().consume(previous)).toBe(false);
    vi.advanceTimersByTime(15_000);
    expect(running.consume(previous)).toBe(false);
    expect(running.consume(running.issue())).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
