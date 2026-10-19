import { AccountIdentityService, LoginThrottle, verifyPassword } from '@keeco/identity';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  hashPassword,
  isPbkdf2Record,
  migrateLegacyIdentity,
  restoreLegacyPasswordHashes
} from '@keeco/identity';
import type { Pool } from 'pg';

/**
 * Legacy identity migration reconciliation (S2). Runs only when the
 * integration database (.local/test-database.yaml) is present: builds
 * legacy-shaped fixture tables in a scratch schema, then dry-run + apply +
 * re-run against the real migration path.
 */

const databaseConfig = resolve('.local/test-database.yaml');
const run = existsSync(databaseConfig) ? describe : describe.skip;

const fixtureId = randomBytes(8).toString('hex');
const FIXTURE_SCHEMA = `legacy_fixture_${fixtureId}`;
const TARGET_SCHEMA = `identity_import_${fixtureId}`;

async function fixturePool(): Promise<Pool> {
  const config = await loadConfig(databaseConfig);
  if (!config.database) throw new Error('Integration database is not configured');
  const pool = createPool({ ...config.database, schema: TARGET_SCHEMA }, () => {});
  try {
    await migrate(pool, resolve('migrations'), TARGET_SCHEMA, { throughVersion: '0251' });
  } catch (error) {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${TARGET_SCHEMA} CASCADE`);
    } finally {
      await pool.end();
    }
    throw error;
  }
  return pool;
}

async function buildLegacyFixture(pool: Pool): Promise<{ pbkdf2Hash: string }> {
  const pbkdf2Hash = await hashPassword('known-fixture-password');
  await pool.query(`DROP SCHEMA IF EXISTS ${FIXTURE_SCHEMA} CASCADE`);
  await pool.query(`CREATE SCHEMA ${FIXTURE_SCHEMA}`);
  await pool.query(`
    CREATE TABLE ${FIXTURE_SCHEMA}.users (
      id text PRIMARY KEY, tenant_id text, email text NOT NULL, display_name text NOT NULL,
      password_hash text, status text NOT NULL, password_reset_required boolean NOT NULL DEFAULT false,
      deleted boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL
    );
    CREATE TABLE ${FIXTURE_SCHEMA}.roles (id text PRIMARY KEY, code text NOT NULL);
    CREATE TABLE ${FIXTURE_SCHEMA}.user_roles (user_id text NOT NULL, role_id text NOT NULL);
    CREATE TABLE ${FIXTURE_SCHEMA}.user_external_identities (
      id text PRIMARY KEY, tenant_id text NOT NULL, user_id text NOT NULL, provider text NOT NULL,
      open_id text NOT NULL, union_id text NOT NULL, email_snapshot text NOT NULL,
      display_name_snapshot text NOT NULL, bound_at timestamptz NOT NULL, external_org_id text NOT NULL
    );
  `);
  const now = new Date();
  const earlier = new Date(now.getTime() - 86_400_000);
  await pool.query(
    `INSERT INTO ${FIXTURE_SCHEMA}.users (id, tenant_id, email, display_name, password_hash, status, deleted, updated_at) VALUES
      ('lg_pbkdf2', 't1', 'Alice@Example.com', 'Alice', $1, 'active', false, $2),
      ('lg_legacy', 't1', 'bob@example.com', 'Bob', 'b044acc111d1' || repeat('0', 52), 'active', false, $2),
      ('lg_nopass', 't1', 'carol@example.com', 'Carol', NULL, 'active', false, $2),
      ('lg_dup_old', 't1', 'dup@example.com', 'Dup Old', NULL, 'active', false, $3),
      ('lg_dup_new', 't1', 'DUP@example.com', 'Dup New', $1, 'active', false, $2),
      ('lg_deleted', 't1', 'gone@example.com', 'Gone', NULL, 'active', true, $2),
      ('lg_suspended', 't1', 'sus@example.com', 'Sus', NULL, 'suspended', false, $2)`,
    [pbkdf2Hash, now, earlier]
  );
  await pool.query(
    `INSERT INTO ${FIXTURE_SCHEMA}.roles (id, code) VALUES ('r1','member'), ('r2','tenant_admin'), ('r3','not_a_role')`
  );
  await pool.query(
    `INSERT INTO ${FIXTURE_SCHEMA}.user_roles (user_id, role_id) VALUES
      ('lg_pbkdf2','r1'), ('lg_pbkdf2','r2'), ('lg_pbkdf2','r3'), ('lg_legacy','r1')`
  );
  await pool.query(
    `INSERT INTO ${FIXTURE_SCHEMA}.user_external_identities
       (id, tenant_id, user_id, provider, open_id, union_id, email_snapshot, display_name_snapshot, bound_at, external_org_id)
     VALUES
       ('xb_1', 't1', 'lg_nopass', 'feishu', 'ou_carol', 'un_carol', 'carol@example.com', 'Carol', $1, 'org_1'),
       ('xb_2', 't1', 'lg_dup_old', 'feishu', 'ou_dup', 'un_dup', 'dup@example.com', 'Dup Old', $1, 'org_1')`,
    [now]
  );
  return { pbkdf2Hash };
}

run('legacy identity migration (PostgreSQL)', () => {
  let pool: Pool;

  afterAll(async () => {
    if (!pool) return;
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${FIXTURE_SCHEMA}, ${TARGET_SCHEMA} CASCADE`);
    } finally {
      await pool.end();
    }
  });

  it('dry-run reports without writing; apply migrates; re-run is idempotent', async () => {
    pool = await fixturePool();
    await buildLegacyFixture(pool);

    // Structural validation helper agrees with the fixture shapes.
    expect(isPbkdf2Record(await hashPassword('x'.repeat(8)))).toBe(true);
    expect(isPbkdf2Record('b044acc111d1'.padEnd(64, '0'))).toBe(false);

    const dry = await migrateLegacyIdentity(pool, {
      tenantId: 'local',
      sourceSchema: FIXTURE_SCHEMA
    });
    expect(dry.apply).toBe(false);
    expect(dry.scanned).toBe(7);
    expect(dry.migrated).toBe(5); // pbkdf2, legacy, nopass, dup_new, suspended
    expect(dry.skippedDuplicate).toBe(1); // dup_old
    expect(dry.skippedDeleted).toBe(1);
    expect(dry.pbkdf2Preserved).toBe(2); // alice + dup_new
    expect(dry.forcedReset).toBe(3); // legacy sha256, no-password, suspended(no... has legacy? no: nopass+suspended+legacy)
    expect(dry.externalIdentitiesPreserved).toBe(2);
    expect(dry.hashValidation.malformed).toBe(0);
    const stored = await pool.query('SELECT count(*)::int AS c FROM identity_users');
    expect(stored.rows[0]!.c).toBe(0);

    const applied = await migrateLegacyIdentity(pool, {
      tenantId: 'local',
      sourceSchema: FIXTURE_SCHEMA,
      apply: true
    });
    expect(applied.migrated).toBe(5);

    const users = await pool.query<{
      email: string;
      status: string;
      roles: string[];
      password_hash: string;
      password_change_required: boolean;
    }>(
      'SELECT email, status, roles, password_hash, password_change_required FROM identity_users ORDER BY email'
    );
    const byEmail = new Map(users.rows.map((row) => [row.email, row]));
    expect(users.rows.length).toBe(5);
    // PBKDF2 hash preserved verbatim; change flag clear.
    expect(byEmail.get('alice@example.com')!.password_change_required).toBe(false);
    expect(isPbkdf2Record(byEmail.get('alice@example.com')!.password_hash)).toBe(true);
    // Roles: valid codes kept, unknown code dropped.
    expect(byEmail.get('alice@example.com')!.roles).toEqual(['member', 'tenant_admin']);
    // Legacy SHA256 + no-password users: forced reset with an unusable random hash.
    expect(byEmail.get('bob@example.com')!.password_change_required).toBe(true);
    expect(isPbkdf2Record(byEmail.get('bob@example.com')!.password_hash)).toBe(true);
    expect(byEmail.get('carol@example.com')!.password_change_required).toBe(true);
    // Duplicate: newest row wins, display name proves it.
    expect(byEmail.get('dup@example.com')).toBeDefined();
    const dup = await pool.query<{ display_name: string }>(
      "SELECT display_name FROM identity_users WHERE email = 'dup@example.com'"
    );
    expect(dup.rows[0]!.display_name).toBe('Dup New');
    // Suspended status carries over.
    expect(byEmail.get('sus@example.com')!.status).toBe('suspended');

    // Round 23 (provisioning ↔ directory sync): every migrated user's
    // projection is materialized as directory bindings in the same
    // transaction, and the import tenant is anchored — the imported users
    // are judgable by the directory from the first authorize() on.
    const bound = await pool.query<{ email: string; codes: string }>(
      `SELECT u.email, COALESCE(jsonb_agg(r.code ORDER BY r.code), '[]'::jsonb)::text AS codes
         FROM identity_users u
         LEFT JOIN identity_user_roles ur ON ur.user_id = u.id
         LEFT JOIN identity_roles r ON r.id = ur.role_id
        GROUP BY u.email ORDER BY u.email`
    );
    expect(Object.fromEntries(bound.rows.map((row) => [row.email, JSON.parse(row.codes)]))).toEqual(
      {
        'alice@example.com': ['member', 'tenant_admin'],
        'bob@example.com': ['member'],
        'carol@example.com': ['member'],
        'dup@example.com': ['member'],
        'sus@example.com': ['member']
      }
    );
    const anchor = await pool.query<{ status: string }>(
      `SELECT status FROM identity_tenants WHERE id = 'local'`
    );
    expect(anchor.rows[0]!.status).toBe('active');

    // Migration map covers every legacy id exactly once.
    const map = await pool.query<{ action: string }>('SELECT action FROM identity_migration_map');
    expect(map.rows.length).toBe(7);
    expect(map.rows.filter((r) => r.action === 'migrated').length).toBe(5);
    expect(map.rows.filter((r) => r.action === 'skipped-duplicate').length).toBe(1);
    expect(map.rows.filter((r) => r.action === 'skipped-deleted').length).toBe(1);

    // Feishu bindings preserved; the duplicate's binding re-points at the winner.
    const external = await pool.query<{
      provider: string;
      legacy_user_id: string;
      identity_user_id: string;
    }>(
      'SELECT provider, legacy_user_id, identity_user_id FROM identity_external_identities ORDER BY id'
    );
    expect(external.rows.length).toBe(2);
    expect(external.rows.every((r) => r.provider === 'feishu')).toBe(true);
    const dupWinner = await pool.query<{ id: string }>(
      "SELECT id FROM identity_users WHERE email = 'dup@example.com'"
    );
    expect(external.rows.find((r) => r.legacy_user_id === 'lg_dup_old')!.identity_user_id).toBe(
      dupWinner.rows[0]!.id
    );

    // This historical importer preserves credential material for audited
    // recovery; member hashes no longer authorize account login.
    const migrated = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM identity_users WHERE email='alice@example.com'"
    );
    expect(await verifyPassword('known-fixture-password', migrated.rows[0]!.password_hash)).toBe(
      true
    );
    const accounts = new AccountIdentityService(pool, {
      sessionTtlMs: 3_600_000,
      rememberMeTtlMs: 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    for (const [email, password] of [
      ['Alice@Example.com', 'known-fixture-password'],
      ['bob@example.com', 'whatever-legacy']
    ] as const)
      expect(await accounts.login({ email, password, ip: null, userAgent: null })).toBeNull();
    accounts.close();

    // Re-run: nothing double-writes.
    const again = await migrateLegacyIdentity(pool, {
      tenantId: 'local',
      sourceSchema: FIXTURE_SCHEMA,
      apply: true
    });
    expect(again.migrated).toBe(0);
    expect(again.alreadyMapped).toBe(7);
    const after = await pool.query('SELECT count(*)::int AS c FROM identity_users');
    expect(after.rows[0]!.c).toBe(5);

    // The importer creates a real PBKDF2 placeholder. The repair must restore
    // exactly that placeholder, not mistake it for a user-upgraded password.
    const repair = await restoreLegacyPasswordHashes(pool, {
      sourceSchema: FIXTURE_SCHEMA,
      apply: true
    });
    expect(repair.restored).toBe(1);
    const restored = await pool.query<{ password_hash: string }>(
      "SELECT password_hash FROM identity_users WHERE email='bob@example.com'"
    );
    expect(restored.rows[0]!.password_hash).toBe('b044acc111d1' + '0'.repeat(52));
    const userPassword = await hashPassword('User-changed-password-123');
    await pool.query("UPDATE identity_users SET password_hash=$1 WHERE email='bob@example.com'", [
      userPassword
    ]);
    const protect = await restoreLegacyPasswordHashes(pool, {
      sourceSchema: FIXTURE_SCHEMA,
      apply: true
    });
    expect(protect.restored).toBe(0);
    expect(protect.alreadyUpgraded).toBe(1);
  }, 120_000);
});
