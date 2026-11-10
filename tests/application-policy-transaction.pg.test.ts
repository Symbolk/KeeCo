import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { CapabilityPermissions, type ApplicationPermissionPort } from '@keeco/execution-plane';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('keeps application policy and business writes on the caller transaction, including missing setting rows', async () => {
  const world = await cloudCredentialWorld();
  try {
    const registered = await world.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'app-policy@example.test', password: 'Isolated-policy-123' }
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const accountId = registered.json().accountId;
    const session = (
      await world.pool.query('SELECT id FROM identity_account_sessions WHERE account_id=$1', [
        accountId
      ])
    ).rows[0];
    const auth = { kind: 'account-session' as const, accountId, sessionId: session.id as string };
    const itemId = newEntityId(),
      key = `application:${itemId}`,
      capability = 'sessions.send';
    const permissions = new CapabilityPermissions(world.pool, () => [
      {
        id: capability,
        name: '发送',
        title: '发送',
        domain: '会话',
        capability,
        sideEffect: 'idempotent',
        schema: { type: 'object' },
        registered: true
      }
    ]);
    const applications: ApplicationPermissionPort = {
      policyKey: (value) => (value === capability ? key : undefined),
      policyFor: (owner, item) =>
        owner === accountId && item === itemId ? { key, capabilities: [capability] } : null,
      declare: async () => {
        throw new Error('No execution declaration in management test');
      },
      matches: async () => false,
      list: async () => []
    };
    permissions.attachApplications(applications);
    const setting = (await permissions.snapshot(auth, key)).capabilities.find(
      (entry) => entry.id === capability
    )!;
    const definitionDigest = setting.definitionDigest;
    // Real setting writer must retain the application authority in its transaction view.
    await permissions.setMode(auth, { capability, revision: 0, definitionDigest }, 'allow', key);
    const client = await world.pool.connect();
    try {
      await client.query('CREATE TEMP TABLE application_policy_business (value TEXT)');
      await client.query('BEGIN');
      const query = vi.spyOn(world.pool, 'query').mockImplementation(() => {
        throw new Error('Second connection forbidden');
      });
      const connect = vi.spyOn(world.pool, 'connect').mockImplementation(() => {
        throw new Error('Second connection forbidden');
      });
      try {
        await permissions.withApplicationPolicyOn(auth, capability, client, async (sameClient) => {
          expect(sameClient).toBe(client);
          await sameClient.query('INSERT INTO application_policy_business VALUES ($1)', [
            'allowed'
          ]);
        });
      } finally {
        query.mockRestore();
        connect.mockRestore();
      }
      await client.query('COMMIT');
      expect((await client.query('SELECT * FROM application_policy_business')).rows).toHaveLength(
        1
      );
      await permissions.setMode(auth, { capability, revision: 1, definitionDigest }, 'deny', key);
      await client.query('BEGIN');
      let invoked = false;
      await expect(
        permissions.withApplicationPolicyOn(auth, capability, client, async () => {
          invoked = true;
        })
      ).rejects.toMatchObject({ statusCode: 403, applicationCapability: capability });
      await client.query('ROLLBACK');
      expect(invoked).toBe(false);
      await permissions.setMode(auth, { capability, revision: 2, definitionDigest }, 'allow', key);
      await client.query('BEGIN');
      await expect(
        permissions.withApplicationPolicyOn(auth, capability, client, async (sameClient) => {
          await sameClient.query('INSERT INTO application_policy_business VALUES ($1)', [
            'must-roll-back'
          ]);
          await sameClient.query(
            "UPDATE account_capability_settings SET mode='deny',revision=revision+1 WHERE account_id=$1 AND executor_key=$2 AND capability=$3",
            [accountId, key, capability]
          );
        })
      ).rejects.toThrow('application_policy_changed');
      await client.query('ROLLBACK');
      expect((await client.query('SELECT * FROM application_policy_business')).rows).toEqual([
        { value: 'allowed' }
      ]);
      // With no row, the shared advisory lock prevents a concurrent first deny
      // from crossing the business commit. The read never inserts a setting.
      await world.pool.query(
        'DELETE FROM account_capability_settings WHERE account_id=$1 AND executor_key=$2',
        [accountId, key]
      );
      await client.query('BEGIN');
      await permissions.withApplicationPolicyOn(auth, capability, client, async () => {});
      const rival = await world.pool.connect();
      try {
        const lock = await rival.query(
          'SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',
          [`${accountId}:${key}:${capability}`]
        );
        expect(lock.rows[0].acquired).toBe(false);
      } finally {
        rival.release();
      }
      await client.query('COMMIT');
      expect(
        (
          await world.pool.query(
            'SELECT * FROM account_capability_settings WHERE account_id=$1 AND executor_key=$2',
            [accountId, key]
          )
        ).rows
      ).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  } finally {
    await world.close();
  }
}, 60000);
