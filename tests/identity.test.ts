import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  DuplicateEmailError,
  IdentityService,
  InMemoryIdentityStore,
  LoginThrottle,
  PgIdentityStore,
  hashPassword,
  hashSessionToken,
  verifyPassword,
  verifyPasswordDetailed,
  type IdentityStore
} from '@keeco/identity';

const BASE_MS = Date.parse('2026-09-17T00:00:00Z');

interface StackHandle {
  store: IdentityStore;
  pool?: Pool;
}

function makeService(handle: StackHandle, clockMs: { value: number }, maxAttempts = 3) {
  let idSeq = 0;
  return new IdentityService({
    store: handle.store,
    tenantId: 'tenant-a',
    sessionTtlMs: 60_000,
    rememberMeTtlMs: 3_600_000,
    throttle: new LoginThrottle({ maxAttempts, lockoutMs: 900_000, now: () => clockMs.value }),
    now: () => new Date(clockMs.value),
    makeId: (prefix) => `${prefix}_${(idSeq++).toString(36).padStart(8, '0')}`
  });
}

function identityContract(
  backend: string,
  make: () => Promise<StackHandle> | StackHandle,
  clean?: () => Promise<void>
) {
  describe(`identity store contract (${backend})`, () => {
    let handle: StackHandle;
    let clockMs: { value: number };
    let service: IdentityService;
    beforeEach(async () => {
      if (clean) await clean();
      handle = await make();
      clockMs = { value: BASE_MS };
      service = makeService(handle, clockMs);
    });
    afterEach(async () => {
      await handle.pool?.end();
    });

    it('creates users, finds them case-insensitively and rejects duplicates', async () => {
      const user = await service.createUser({
        email: 'Alice@Example.com',
        displayName: 'Alice',
        password: 'correct-horse-battery'
      });
      expect(user.id).toMatch(/^usr_/);
      expect(user.email).toBe('alice@example.com');
      expect(user.roles).toEqual(['member']);
      expect(user.status).toBe('active');
      const found = await handle.store.findUserByEmail('tenant-a', 'ALICE@example.COM');
      expect(found?.id).toBe(user.id);
      expect(await handle.store.findUserByEmail('tenant-a', 'nobody@example.com')).toBeNull();
      expect(await handle.store.findUserByEmail('other-tenant', 'alice@example.com')).toBeNull();
      await expect(
        service.createUser({
          email: 'alice@example.com',
          displayName: 'A2',
          password: 'long-enough'
        })
      ).rejects.toThrow(DuplicateEmailError);
      const listed = await service.listUsers();
      expect(listed.map((entry) => entry.email)).toEqual(['alice@example.com']);
    });

    it('hashes and verifies passwords; unknown formats never authenticate', async () => {
      const stored = await hashPassword('s3cret-password');
      expect(stored.startsWith('$pbkdf2-sha256$600000$')).toBe(true);
      await expect(verifyPassword('s3cret-password', stored)).resolves.toBe(true);
      await expect(verifyPassword('wrong-password', stored)).resolves.toBe(false);
      await expect(verifyPassword('s3cret-password', '$sha256$deadbeef$cafe')).resolves.toBe(false);
      await expect(verifyPassword('s3cret-password', 'not-a-hash')).resolves.toBe(false);
    });

    it('verifies legacy peppered-SHA256 only with a configured pepper and reports the scheme', async () => {
      // Construction pinned by the old Go hasher
      // (backend/internal/modules/identity/integration/password/hasher.go):
      // 64-hex sha256("<pepper>:<password>"), pepper "tongminglaic-v1" in the
      // legacy deployment. The same expression appears in the old seed
      // migrations (digest('tongminglaic-v1:TongmingLAIC2026.', 'sha256')).
      const legacy = createHash('sha256').update('tongminglaic-v1:legacy-password').digest('hex');
      expect(legacy).toMatch(/^[0-9a-f]{64}$/);
      // No pepper configured: legacy hashes never authenticate.
      await expect(verifyPasswordDetailed('legacy-password', legacy)).resolves.toBe(false);
      // With the pepper: match is reported as 'legacy' so the caller upgrades.
      await expect(
        verifyPasswordDetailed('legacy-password', legacy, 'tongminglaic-v1')
      ).resolves.toBe('legacy');
      await expect(
        verifyPasswordDetailed('wrong-password', legacy, 'tongminglaic-v1')
      ).resolves.toBe(false);
      await expect(
        verifyPasswordDetailed('legacy-password', `${legacy}ff`, 'tongminglaic-v1')
      ).resolves.toBe(false);
      // PBKDF2 records report 'pbkdf2' with or without a pepper.
      const stored = await hashPassword('s3cret-password');
      await expect(verifyPasswordDetailed('s3cret-password', stored)).resolves.toBe('pbkdf2');
      await expect(
        verifyPasswordDetailed('s3cret-password', stored, 'tongminglaic-v1')
      ).resolves.toBe('pbkdf2');
    });

    it('CAS-upgrades a legacy hash to PBKDF2 on successful login', async () => {
      const legacy = createHash('sha256').update('tongminglaic-v1:carol-legacy-1').digest('hex');
      await handle.store.createUser({
        id: 'usr_carol',
        tenantId: 'tenant-a',
        email: 'carol@example.com',
        displayName: 'Carol',
        roles: ['member'],
        passwordHash: legacy,
        passwordChangeRequired: true
      });
      const peppered = new IdentityService({
        store: handle.store,
        tenantId: 'tenant-a',
        sessionTtlMs: 60_000,
        rememberMeTtlMs: 60_000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60_000 }),
        legacyPasswordPepper: 'tongminglaic-v1'
      });
      const login = await peppered.login({
        email: 'carol@example.com',
        password: 'carol-legacy-1',
        ip: '127.0.0.1',
        userAgent: 'vitest'
      });
      expect(login.ok).toBe(true);
      const after = await handle.store.getUser('usr_carol');
      expect(after?.passwordHash.startsWith('$pbkdf2-sha256$')).toBe(true);
      expect(after?.passwordChangeRequired).toBe(false);
      // Second login runs on the upgraded PBKDF2 hash.
      const again = await peppered.login({
        email: 'carol@example.com',
        password: 'carol-legacy-1',
        ip: '127.0.0.1',
        userAgent: 'vitest'
      });
      expect(again.ok).toBe(true);
    });

    it('logs in, issues a session and resolves it until logout', async () => {
      await service.createUser({
        email: 'bob@example.com',
        displayName: 'Bob',
        password: 'bob-password-1'
      });
      const login = await service.login({
        email: 'BOB@example.com',
        password: 'bob-password-1',
        rememberMe: true,
        ip: '127.0.0.1',
        userAgent: 'vitest'
      });
      expect(login.ok).toBe(true);
      if (!login.ok) return;
      expect(login.sessionToken.length).toBeGreaterThan(32);
      expect(login.session.rememberMe).toBe(true);
      // Only the hash persists; the raw token never reaches the store.
      const stored = await handle.store.getSessionByTokenHash(hashSessionToken(login.sessionToken));
      expect(stored?.tokenHash).not.toBe(login.sessionToken);
      const resolved = await service.resolveSession(login.sessionToken);
      expect(resolved?.user.email).toBe('bob@example.com');
      await service.logout(login.sessionToken);
      expect(await service.resolveSession(login.sessionToken)).toBeNull();
    });

    it('expires sessions past their TTL', async () => {
      await service.createUser({
        email: 'carol@example.com',
        displayName: 'Carol',
        password: 'carol-password'
      });
      const login = await service.login({
        email: 'carol@example.com',
        password: 'carol-password',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('login should succeed');
      expect(await service.resolveSession(login.sessionToken)).not.toBeNull();
      clockMs.value += 61_000;
      expect(await service.resolveSession(login.sessionToken)).toBeNull();
    });

    it('throttles failures, locks out with the loginAttempt contract and recovers', async () => {
      await service.createUser({
        email: 'dan@example.com',
        displayName: 'Dan',
        password: 'dan-password-1'
      });
      for (let attempt = 0; attempt < 3; attempt++) {
        const failed = await service.login({
          email: 'dan@example.com',
          password: 'wrong',
          ip: '10.0.0.1',
          userAgent: null
        });
        expect(failed.ok).toBe(false);
        if (failed.ok) return;
        expect(failed.code).toBe('E100002');
        expect(failed.attempt.maximum).toBe(3);
        expect(failed.attempt.remaining).toBe(2 - attempt);
      }
      const locked = await service.login({
        email: 'dan@example.com',
        password: 'dan-password-1',
        ip: '10.0.0.1',
        userAgent: null
      });
      expect(locked.ok).toBe(false);
      if (locked.ok) return;
      expect(locked.code).toBe('E100007');
      expect(locked.attempt.remaining).toBe(0);
      expect(locked.attempt.retryAfterSeconds).toBeGreaterThan(0);
      clockMs.value += 901_000;
      const retried = await service.login({
        email: 'dan@example.com',
        password: 'dan-password-1',
        ip: '10.0.0.1',
        userAgent: null
      });
      expect(retried.ok).toBe(true);
    });

    it('does not enumerate accounts and rejects inactive users', async () => {
      const missing = await service.login({
        email: 'ghost@example.com',
        password: 'whatever-1',
        ip: null,
        userAgent: null
      });
      expect(missing.ok).toBe(false);
      if (missing.ok) return;
      expect(missing.code).toBe('E100002');
      const user = await service.createUser({
        email: 'erin@example.com',
        displayName: 'Erin',
        password: 'erin-password'
      });
      await handle.store.setUserStatus(user.id, 'suspended', new Date(BASE_MS).toISOString());
      const inactive = await service.login({
        email: 'erin@example.com',
        password: 'erin-password',
        ip: null,
        userAgent: null
      });
      expect(inactive.ok).toBe(false);
      if (inactive.ok) return;
      expect(inactive.code).toBe('E100003');
    });

    it('changes passwords with the current one and revokes other sessions', async () => {
      await service.createUser({
        email: 'fran@example.com',
        displayName: 'Fran',
        password: 'fran-password'
      });
      const first = await service.login({
        email: 'fran@example.com',
        password: 'fran-password',
        ip: null,
        userAgent: null
      });
      const second = await service.login({
        email: 'fran@example.com',
        password: 'fran-password',
        ip: null,
        userAgent: null
      });
      if (!first.ok || !second.ok) throw new Error('logins should succeed');
      const wrong = await service.changePassword({
        userId: first.user.id,
        sessionId: first.session.id,
        currentPassword: 'not-the-password',
        newPassword: 'fran-password-2'
      });
      expect(wrong.ok).toBe(false);
      const weak = await service.changePassword({
        userId: first.user.id,
        sessionId: first.session.id,
        currentPassword: 'fran-password',
        newPassword: 'short'
      });
      expect(weak.ok).toBe(false);
      const changed = await service.changePassword({
        userId: first.user.id,
        sessionId: first.session.id,
        currentPassword: 'fran-password',
        newPassword: 'fran-password-2'
      });
      expect(changed.ok).toBe(true);
      // Current session survives; the other session is revoked.
      expect(await service.resolveSession(first.sessionToken)).not.toBeNull();
      expect(await service.resolveSession(second.sessionToken)).toBeNull();
      const relogin = await service.login({
        email: 'fran@example.com',
        password: 'fran-password-2',
        ip: null,
        userAgent: null
      });
      expect(relogin.ok).toBe(true);
    });
  });
}

identityContract('in-memory', () => ({ store: new InMemoryIdentityStore() }));

const databaseConfig = resolve('.local/test-database.yaml');
if (existsSync(databaseConfig)) {
  identityContract(
    'PostgreSQL',
    async () => {
      const config = await loadConfig(databaseConfig);
      if (!config.database) throw new Error('Integration database is not configured');
      const pool = createPool(config.database, () => {});
      await migrate(pool, resolve('migrations'));
      return { store: new PgIdentityStore(pool), pool };
    },
    async () => {
      const config = await loadConfig(databaseConfig);
      if (!config.database) return;
      const pool = createPool(config.database, () => {});
      try {
        await migrate(pool, resolve('migrations'));
        await pool.query(
          // CASCADE: 0040 added FK children (identity_user_roles, role
          // assignments, audit log) to the shared test schema.
          'TRUNCATE identity_external_identities, identity_migration_map, identity_users, identity_sessions CASCADE'
        );
      } finally {
        await pool.end();
      }
    }
  );
}
