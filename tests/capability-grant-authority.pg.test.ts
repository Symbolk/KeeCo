import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { AccountIdentityService, LoginThrottle } from '@keeco/identity';
import {
  CapabilityPermissions,
  permissionDigest,
  SYSTEM_PERMISSION_KEY,
  type PermissionOffer
} from '@keeco/execution-plane';
import { newEntityId } from '@keeco/ids';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

async function world(throughVersion?: string) {
  const config = await loadConfig(
    process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
  );
  if (!config.database) throw new Error('Independent test database required');
  const schema = `grant_authority_${randomBytes(6).toString('hex')}`;
  const pool = createPool(boundedTestDatabase(config.database, schema), () => {});
  const accounts = new AccountIdentityService(pool, {
    sessionTtlMs: 600_000,
    rememberMeTtlMs: 600_000,
    throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60_000 })
  });
  const close = async () => {
    accounts.close();
    await accounts.drain();
    await dropTestSchema(pool, schema);
    await pool.end();
  };
  try {
    await migrate(pool, resolve('migrations'), schema, throughVersion ? { throughVersion } : {});
    const { login } = await accounts.register({
      email: 'grant@example.test',
      password: 'Isolated-Grant-2026!',
      ip: null,
      userAgent: null
    });
    const auth = login.principal.authentication;
    const catalog = [
      {
        id: 'knowledge.search',
        capability: 'knowledge.search',
        title: 'Search',
        domain: '知识',
        registered: true,
        sideEffect: 'none' as const,
        schema: { type: 'object' }
      }
    ];
    const permissions = new CapabilityPermissions(pool, () => catalog);
    const personal = (await permissions.identity(auth)).contexts.find(
      (c) => c.kind === 'personal'
    )!;
    const tenant = newEntityId(),
      member = newEntityId();
    await pool.query(
      "INSERT INTO identity_tenants(id,name,status,kind) VALUES($1,'Grant company','active','organization')",
      [tenant]
    );
    await pool.query(
      "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES($1,$2,'member@example.test','Member','active','[]','',now(),now())",
      [member, tenant]
    );
    await pool.query(
      'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
      [member, auth.accountId, tenant]
    );
    const offer: PermissionOffer = {
      capability: 'knowledge.search',
      title: 'Search',
      executorKey: 'builtin:assistant',
      scope: {
        kind: 'resources',
        contextIds: [personal.id],
        definitionDigest: permissionDigest(catalog[0]!.schema)
      },
      scopeLabel: '',
      canRemember: true
    };
    return { pool, schema, close, permissions, auth, catalog, personal, tenant, member, offer };
  } catch (error) {
    await close();
    throw error;
  }
}

describe.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'capability grant authority in isolated PostgreSQL',
  () => {
    it('keeps system permissions owner-scoped across callers and revokes their exact persisted grant', async () => {
      const w = await world();
      try {
        const definition = w.permissions.definition('knowledge.search')!;
        await w.permissions.setMode(
          w.auth,
          {
            capability: 'knowledge.search',
            revision: 0,
            definitionDigest: permissionDigest(definition)
          },
          'unset',
          SYSTEM_PERMISSION_KEY
        );
        const saved = await w.permissions.save(w.auth, { ...w.offer, settingsRevision: 1 });
        for (const executor of [
          'builtin:assistant',
          'agent:another:installation',
          'external:codex'
        ]) {
          const state = await w.permissions.contexts(w.auth, 'knowledge.search', executor);
          expect(state).toMatchObject({
            mode: 'allow',
            settingsExecutorKey: SYSTEM_PERMISSION_KEY
          });
          expect(state.authorizationScope?.contextIds).toEqual([w.personal.id]);
          expect(await w.permissions.allows(w.auth, { ...w.offer, executorKey: executor })).toBe(
            true
          );
        }
        if (w.offer.scope.kind !== 'resources') throw new Error('Expected resource grant fixture');
        // A personal grant cannot silently include the linked enterprise membership.
        expect(
          await w.permissions.allows(w.auth, {
            ...w.offer,
            scope: { ...w.offer.scope, contextIds: [w.member] }
          })
        ).toBe(false);
        await w.permissions.revoke(w.auth, saved.id, saved.revision);
        expect(
          (await w.permissions.contexts(w.auth, 'knowledge.search', 'external:codex')).mode
        ).toBe('unset');
        expect(
          await w.permissions.allows(w.auth, { ...w.offer, executorKey: 'external:codex' })
        ).toBe(false);
      } finally {
        await w.close();
      }
    });
    it('requires an explicit enterprise policy while keeping personal authorization independent', async () => {
      const w = await world();
      try {
        const contexts = (await w.permissions.contexts(w.auth, 'knowledge.search')).contexts;
        expect(contexts.map((c) => c.id)).toEqual([w.personal.id]);
        await w.permissions.setEnabled(w.auth, 'knowledge.search', true, 0);
        expect(
          (await w.permissions.contexts(w.auth, 'knowledge.search')).authorizationScope?.contextIds
        ).toEqual([w.personal.id]);
        await expect(
          w.permissions.save(w.auth, {
            ...w.offer,
            scope: { ...w.offer.scope, kind: 'resources', contextIds: [w.member] }
          })
        ).rejects.toThrow();
      } finally {
        await w.close();
      }
    });
    it('checks executor, registration and exact schema at the service write boundary', async () => {
      const w = await world();
      try {
        await expect(
          w.permissions.save(w.auth, {
            ...w.offer,
            executorKey: `agent:${newEntityId()}:${newEntityId()}`
          })
        ).rejects.toThrow();
        await expect(
          w.permissions.save(w.auth, {
            ...w.offer,
            scope: {
              kind: 'resources',
              contextIds: [w.personal.id],
              definitionDigest: '0'.repeat(64)
            }
          })
        ).rejects.toThrow();
        w.catalog[0]!.registered = false;
        await expect(w.permissions.save(w.auth, w.offer)).rejects.toThrow();
        expect((await w.pool.query('SELECT * FROM capability_authorizations')).rows).toHaveLength(
          0
        );
        expect(
          (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
        ).toHaveLength(0);
      } finally {
        await w.close();
      }
    });
    it('rolls back the setting and its event when enterprise authority changes during the transaction', async () => {
      const w = await world();
      try {
        await w.pool.query(
          "INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='tenant_admin'",
          [w.member]
        );
        await w.permissions.setEnterprisePolicy(w.auth, {
          tenantId: w.tenant,
          capability: 'knowledge.search',
          allowUse: true,
          allowDelegation: true,
          allowPersistent: true,
          revision: 0
        });
        await w.pool
          .query(`CREATE FUNCTION change_grant_authority() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          UPDATE capability_enterprise_policies SET allow_delegation=false,revision=revision+1;
          RETURN NEW; END $$`);
        await w.pool.query(
          'CREATE TRIGGER change_grant_authority AFTER INSERT ON account_capability_settings FOR EACH ROW EXECUTE FUNCTION change_grant_authority()'
        );
        await expect(
          w.permissions.setEnabled(w.auth, 'knowledge.search', true, 0)
        ).rejects.toThrow();
        expect((await w.pool.query('SELECT * FROM account_capability_settings')).rows).toHaveLength(
          0
        );
        expect(
          (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
        ).toHaveLength(0);
        expect(
          (await w.pool.query('SELECT allow_delegation FROM capability_enterprise_policies'))
            .rows[0]?.allow_delegation
        ).toBe(true);
        await w.pool.query('DROP TRIGGER change_grant_authority ON account_capability_settings');
        await w.permissions.setEnabled(w.auth, 'knowledge.search', true, 0);
        expect(
          (await w.permissions.contexts(w.auth, 'knowledge.search')).authorizationScope?.contextIds
        ).toEqual([w.personal.id, w.member].sort());
        await w.pool.query(
          'UPDATE capability_enterprise_policies SET allow_delegation=false,revision=revision+1'
        );
        expect(
          (await w.permissions.contexts(w.auth, 'knowledge.search')).contexts.map((c) => c.id)
        ).toEqual([w.personal.id]);
      } finally {
        await w.close();
      }
    });
    it('rechecks membership inside the original save transaction instead of granting from a stale offer', async () => {
      const w = await world();
      try {
        await w.pool.query(
          "INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code='tenant_admin'",
          [w.member]
        );
        await w.permissions.setEnterprisePolicy(w.auth, {
          tenantId: w.tenant,
          capability: 'knowledge.search',
          allowUse: true,
          allowDelegation: true,
          allowPersistent: true,
          revision: 0
        });
        const lock = w.permissions.participation.lockAuthorizationContexts.bind(
          w.permissions.participation
        );
        vi.spyOn(w.permissions.participation, 'lockAuthorizationContexts').mockImplementationOnce(
          async (source, ids, client) => {
            await w.pool.query(
              "UPDATE identity_account_memberships SET status='left' WHERE user_id=$1",
              [w.member]
            );
            return lock(source, ids, client);
          }
        );
        await expect(
          w.permissions.save(w.auth, {
            ...w.offer,
            scope: {
              kind: 'resources',
              contextIds: [w.member],
              definitionDigest: permissionDigest(w.catalog[0]!.schema)
            }
          })
        ).rejects.toThrow();
        expect((await w.pool.query('SELECT * FROM capability_authorizations')).rows).toHaveLength(
          0
        );
        expect(
          (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
        ).toHaveLength(0);
      } finally {
        await w.close();
      }
    });
    it('retains one personal grant and one event under competing writes and preserves explicit revocation', async () => {
      const w = await world();
      try {
        const results = await Promise.allSettled([
          w.permissions.setEnabled(w.auth, 'knowledge.search', true, 0),
          w.permissions.setEnabled(w.auth, 'knowledge.search', true, 0)
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(
          (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
        ).toHaveLength(1);
        const saved = await w.permissions.save(w.auth, w.offer);
        const settingEvent = (
          await w.pool.query(
            'SELECT e.* FROM capability_authorizations g JOIN account_capability_setting_events e ON e.id=g.setting_event_id WHERE g.id=$1',
            [saved.id]
          )
        ).rows[0];
        expect(settingEvent).toMatchObject({
          account_id: w.auth.accountId,
          executor_key: w.offer.executorKey,
          capability: w.offer.capability,
          mode: 'allow',
          revision: 2
        });
        await w.permissions.revoke(w.auth, saved.id, saved.revision);
        expect((await w.permissions.contexts(w.auth, 'knowledge.search')).mode).toBe('unset');
        expect(
          (
            await w.pool.query(
              'SELECT action FROM capability_authorization_events ORDER BY created_at,id'
            )
          ).rows.map((r) => r.action)
        ).toEqual(['grant', 'revoke']);
        expect(
          (await w.pool.query('SELECT setting_event_id FROM capability_authorization_events')).rows
        ).toEqual([{ setting_event_id: settingEvent.id }, { setting_event_id: settingEvent.id }]);
      } finally {
        await w.close();
      }
    });
    it.each(['allow', 'deny'] as const)(
      'does not erase a later independent %s when an older grant is revoked',
      async (mode) => {
        const w = await world();
        try {
          const saved = await w.permissions.save(w.auth, w.offer);
          await w.permissions.setMode(
            w.auth,
            {
              capability: w.offer.capability,
              revision: 1,
              definitionDigest: permissionDigest(w.permissions.definition(w.offer.capability))
            },
            mode
          );
          // Equal timestamps cannot establish which confirmation owns the setting.
          await w.pool.query(
            'UPDATE account_capability_settings SET updated_at=(SELECT updated_at FROM capability_authorizations WHERE id=$1)',
            [saved.id]
          );
          await w.permissions.revoke(w.auth, saved.id, saved.revision);
          expect(await w.permissions.contexts(w.auth, w.offer.capability)).toMatchObject({
            mode,
            settingsRevision: 2
          });
          expect(
            (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
          ).toHaveLength(2);
          expect(
            (
              await w.pool.query('SELECT revoked_at FROM capability_authorizations WHERE id=$1', [
                saved.id
              ])
            ).rows[0].revoked_at
          ).not.toBeNull();
        } finally {
          await w.close();
        }
      }
    );
    it('keeps historical grants unproven instead of inferring a setting event from time', async () => {
      const w = await world('0363');
      try {
        // Seed the old version's record shape; the current writer requires the
        // new evidence column and must not run against an unmigrated database.
        const scope = {
          contextIds: [w.personal.id],
          definitionDigest: permissionDigest(w.catalog[0]!.schema)
        };
        await w.pool.query(
          `INSERT INTO account_capability_settings(account_id,executor_key,capability,enabled,revision,authorization_scope,mode)
          VALUES($1,$2,$3,true,1,$4,'allow')`,
          [w.auth.accountId, w.offer.executorKey, w.offer.capability, scope]
        );
        await w.pool.query(
          `INSERT INTO account_capability_setting_events(id,account_id,executor_key,capability,enabled,revision,authorization_scope,mode)
          VALUES($1,$2,$3,$4,true,1,$5,'allow')`,
          [newEntityId(), w.auth.accountId, w.offer.executorKey, w.offer.capability, scope]
        );
        const id = newEntityId();
        await w.pool.query(
          `INSERT INTO capability_authorizations(id,account_id,executor_key,capability,scope,scope_digest)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [
            id,
            w.auth.accountId,
            w.offer.executorKey,
            w.offer.capability,
            w.offer.scope,
            permissionDigest(w.offer.scope)
          ]
        );
        await migrate(w.pool, resolve('migrations'), w.schema);
        expect(
          (await w.pool.query('SELECT policy_basis FROM account_capability_setting_events')).rows
        ).toEqual([{ policy_basis: null }]);
        expect(
          (
            await w.pool.query(
              'SELECT setting_event_id FROM capability_authorizations WHERE id=$1',
              [id]
            )
          ).rows
        ).toEqual([{ setting_event_id: null }]);
        await w.permissions.revoke(w.auth, id, 1);
        expect(await w.permissions.contexts(w.auth, w.offer.capability)).toMatchObject({
          mode: 'allow',
          settingsRevision: 1
        });
        expect(
          (
            await w.pool.query(
              'SELECT setting_event_id FROM capability_authorization_events WHERE authorization_id=$1',
              [id]
            )
          ).rows
        ).toEqual([{ setting_event_id: null }]);
      } finally {
        await w.close();
      }
    });
    it('serializes a grant replacement with revocation without clearing the replacement', async () => {
      const w = await world();
      try {
        const saved = await w.permissions.save(w.auth, w.offer);
        const [replacement, revocation] = await Promise.allSettled([
          w.permissions.save(w.auth, w.offer),
          w.permissions.revoke(w.auth, saved.id, saved.revision)
        ]);
        // A replacement that read the old setting may lose its CAS; revocation
        // that observes a new grant revision must lose its CAS. Neither deadlocks.
        expect([replacement, revocation].some((r) => r.status === 'fulfilled')).toBe(true);
        for (const result of [replacement, revocation]) {
          if (result.status === 'rejected')
            expect(String(result.reason)).toMatch(/(?:capability_setting|authorization)_conflict/);
        }
        const grant = (
          await w.pool.query('SELECT * FROM capability_authorizations WHERE id=$1', [saved.id])
        ).rows[0];
        const setting = await w.permissions.contexts(w.auth, w.offer.capability);
        if (grant.revoked_at === null) {
          expect(setting.mode).toBe('allow');
          const event = (
            await w.pool.query(
              'SELECT revision FROM account_capability_setting_events WHERE id=$1',
              [grant.setting_event_id]
            )
          ).rows[0];
          expect(event.revision).toBe(setting.settingsRevision);
        } else {
          expect(setting.mode).toBe('unset');
        }
      } finally {
        await w.close();
      }
    });
    it('rolls back replacement settings and exact event references if the grant event cannot commit', async () => {
      const w = await world();
      try {
        const saved = await w.permissions.save(w.auth, w.offer);
        const before = (
          await w.pool.query('SELECT * FROM capability_authorizations WHERE id=$1', [saved.id])
        ).rows[0];
        await w.pool
          .query(`CREATE FUNCTION refuse_grant_event() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN RAISE EXCEPTION 'injected_grant_event_failure'; END $$`);
        await w.pool
          .query(`CREATE TRIGGER refuse_grant_event BEFORE INSERT ON capability_authorization_events
          FOR EACH ROW EXECUTE FUNCTION refuse_grant_event()`);
        await expect(w.permissions.save(w.auth, w.offer)).rejects.toThrow(
          'injected_grant_event_failure'
        );
        expect(
          (await w.pool.query('SELECT * FROM capability_authorizations WHERE id=$1', [saved.id]))
            .rows[0]
        ).toEqual(before);
        expect((await w.permissions.contexts(w.auth, w.offer.capability)).settingsRevision).toBe(1);
        expect(
          (await w.pool.query('SELECT * FROM account_capability_setting_events')).rows
        ).toHaveLength(1);
        expect(
          (await w.pool.query('SELECT * FROM capability_authorization_events')).rows
        ).toHaveLength(1);
        await w.pool.query('DROP TRIGGER refuse_grant_event ON capability_authorization_events');
        const replacement = await w.permissions.save(w.auth, w.offer);
        expect(replacement).toEqual({ id: saved.id, revision: 2 });
        const eventRefs = (
          await w.pool.query(
            'SELECT setting_event_id FROM capability_authorization_events ORDER BY revision'
          )
        ).rows;
        expect(eventRefs).toHaveLength(2);
        expect(eventRefs[0]!.setting_event_id).toBe(before.setting_event_id);
        expect(eventRefs[1]!.setting_event_id).not.toBe(before.setting_event_id);
        await expect(w.permissions.revoke(w.auth, saved.id, saved.revision)).rejects.toThrow(
          'authorization_conflict'
        );
        await w.permissions.revoke(w.auth, replacement.id, replacement.revision);
        expect((await w.permissions.contexts(w.auth, w.offer.capability)).mode).toBe('unset');
      } finally {
        await w.close();
      }
    });
  }
);
