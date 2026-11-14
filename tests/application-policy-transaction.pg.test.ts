import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { CapabilityPermissions, type ApplicationPermissionPort } from '@keeco/execution-plane';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it('retains the caller transaction and identity while ignoring legacy per-operation decisions', async () => {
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
      await permissions.withApplicationPolicyOn(auth, capability, client, async (sameClient) => {
        await sameClient.query(
          "INSERT INTO application_policy_business VALUES ('still-available')"
        );
      });
      await client.query('COMMIT');
      expect(
        (await client.query('SELECT value FROM application_policy_business ORDER BY value')).rows
      ).toEqual([{ value: 'allowed' }, { value: 'still-available' }]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  } finally {
    await world.close();
  }
}, 60000);
