import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { PgPeerSessionAuthorization } from '../packages/identity/src/peer-authorization-pg.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

it('serializes a remote commit with revocation and rejects the stale grant on the next operation', async () => {
  const loaded = await loadConfig('.local/test-database.yaml');
  if (!loaded.database) throw new Error('Independent test database required');
  const schema = 'peercommit_' + newEntityId().replaceAll('-', '');
  const pool = createPool(boundedTestDatabase(loaded.database, schema), () => {});
  const binding = {
    accountId: newEntityId(),
    deviceId: newEntityId(),
    pairingId: newEntityId(),
    grantId: newEntityId(),
    sessionId: newEntityId(),
    instanceId: newEntityId(),
    revision: 1,
    credentialGeneration: 1
  };
  let release: (() => void) | undefined;
  let running: Promise<unknown> | undefined;
  let revoking: Promise<unknown> | undefined;
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    // Storage-only boundary test; no model execution. Minimal authoritative rows.
    await pool.query(`CREATE TABLE identity_trust_clock(singleton integer PRIMARY KEY,floor timestamptz);
      CREATE TABLE identity_accounts(id text PRIMARY KEY,status text,authentication_mode text);
      CREATE TABLE identity_login_devices(id text PRIMARY KEY,account_id text,blocked_at timestamptz);
      CREATE TABLE identity_device_credential_generations(device_id text,generation integer,issued_via text,retired_at timestamptz,expires_at timestamptz);
      CREATE TABLE identity_pairing_invitations(id text PRIMARY KEY,account_id text,consumed_device_id text,purpose text,revoked_at timestamptz);
      CREATE TABLE identity_peer_grants(id text PRIMARY KEY,account_id text,device_id text,pairing_id text,resource_id text,revision integer,revoked_at timestamptz,expires_at timestamptz,scope_json jsonb);
      CREATE TABLE identity_audit_log(tenant_id text,actor_kind text CHECK(actor_kind IN ('user','service','account','host')),actor_subject_id text,action text,resource_type text,resource_id text,payload jsonb,created_at timestamptz);
      CREATE TABLE committed_effects(id text PRIMARY KEY);`);
    await pool.query("INSERT INTO identity_accounts VALUES($1,'active','account')", [
      binding.accountId
    ]);
    await pool.query('INSERT INTO identity_login_devices VALUES($1,$2,NULL)', [
      binding.deviceId,
      binding.accountId
    ]);
    await pool.query(
      "INSERT INTO identity_device_credential_generations VALUES($1,1,$2,NULL,now()+interval '1 hour')",
      [binding.deviceId, 'pairing:' + binding.pairingId]
    );
    await pool.query(
      "INSERT INTO identity_pairing_invitations VALUES($1,$2,$3,'device-connect',NULL)",
      [binding.pairingId, binding.accountId, binding.deviceId]
    );
    await pool.query(
      "INSERT INTO identity_peer_grants VALUES($1,$2,$3,$4,$5,1,NULL,now()+interval '1 hour',$6)",
      [
        binding.grantId,
        binding.accountId,
        binding.deviceId,
        binding.pairingId,
        binding.instanceId,
        JSON.stringify({
          session: { sessionIds: [binding.sessionId], actions: ['read', 'control.stop'] }
        })
      ]
    );
    const authorization = new PgPeerSessionAuthorization(pool);
    let entered!: () => void;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    running = authorization.guard(binding, 'control.stop', async () => {
      entered();
      await gate;
      await pool.query('INSERT INTO committed_effects VALUES($1)', [newEntityId()]);
    });
    await Promise.race([ready, running]);
    const revoker = await pool.connect();
    try {
      const pid = (await revoker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      revoking = revoker.query(
        'UPDATE identity_peer_grants SET revoked_at=now(),revision=2 WHERE id=$1',
        [binding.grantId]
      );
      await expect
        .poll(
          async () =>
            (await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1', [pid]))
              .rows[0]?.wait_event_type
        )
        .toBe('Lock');
      release?.();
      await running;
      await revoking;
    } finally {
      release?.();
      await Promise.allSettled([running, revoking]);
      revoker.release?.();
    }
    expect((await pool.query('SELECT * FROM committed_effects')).rowCount).toBe(1);
    await expect(
      authorization.guard(binding, 'control.stop', async () => {
        throw new Error('must not dispatch');
      })
    ).rejects.toThrow('peer_resource_denied');
    const audit = (await pool.query('SELECT * FROM identity_audit_log')).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0].actor_kind).toBe('host');
    expect(audit[0].actor_subject_id).toBe(binding.deviceId);
    expect(audit[0].payload.source).toBe('peer-device');
  } finally {
    release?.();
    await Promise.allSettled([running, revoking]);
    try {
      await dropTestSchema(pool, schema);
    } finally {
      await pool.end();
    }
  }
}, 30000);
