/**
 * Claim write faces behind one port (A01 ruling `a01-ruling-a02-g4-g5.md`
 * §二.3): the authorizer's two write paths — I02 default-pointer repair and
 * claim import — move here so a PG composition can supply its own twin while
 * the SQLite default keeps the exact behavior it had inline.
 *
 * - `SqliteAccountClaimWrites` holds the bodies moved VERBATIM from
 *   `account-claim-authorizer.ts` (no logic edit).
 * - `PgAccountClaimWrites` is the PG twin of `repairDefault` only. Claim
 *   import has no cloud consumer (T1 is desktop-driven: the desktop
 *   materializes the cloud account locally, never the other way), so it
 *   refuses with a typed code; the gap is recorded in the unfinished bucket,
 *   never faked.
 */

import { newEntityId } from '@keeco/ids';
import type { Pool } from 'pg';
import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';
import { hashSessionToken } from './store.js';
import type { AccountMergePort } from './account-merge.js';

/** Typed import validation: caller-side assembly bugs, never merge failures. */
export class AccountClaimImportError extends Error {
  constructor(readonly code: 'claim_import_account_required' | 'claim_import_unsupported') {
    super(
      code === 'claim_import_account_required'
        ? '认领导入需要远端账号 id。'
        : '该宿主不提供认领导入。'
    );
    this.name = 'AccountClaimImportError';
  }
}

export interface ClaimedAccountImport {
  accountId: string;
  email?: string;
  displayName?: string;
  attestedBy: string;
  /** Trusted local composition only: retain the personal resource owner on claim. */
  localOwner?: { userId: string; tenantId: string };
  /** Session material the route holds for the remote side (already cloud-
   * authenticated); when present the token resolves locally after import. */
  session?: {
    token: string;
    expiresAt: string;
    deviceKey?: string;
    userAgent?: string | null;
    ip?: string | null;
  };
}

export interface AccountClaimWritePort {
  /** I02 default-pointer repair when the claim retires the local default. */
  repairDefault(input: { retiredLocalId: string; survivorId: string }): Promise<void>;
  /** Materialize the complete local identity shape for a claimed account. */
  importClaimedAccount(
    input: ClaimedAccountImport
  ): Promise<{ accountId: string; created: boolean; completed: boolean }>;
}

export class SqliteAccountClaimWrites implements AccountClaimWritePort {
  constructor(
    private readonly db: SqliteOwnerDatabase,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** Resume only a durably confirmed claim of this host's singleton account. */
  async recoverLocalDefault(merge: AccountMergePort): Promise<void> {
    const plans = await this.db.query(
      `SELECT p.id FROM identity_account_merge_plans p
       JOIN identity_local_defaults d ON d.account_id=p.source_account_id
       WHERE d.singleton=1 AND p.note='account-claim'
         AND p.status IN ('confirmed','executing','completed') LIMIT 2`
    );
    if (plans.rows.length > 1) throw new AccountClaimImportError('claim_import_unsupported');
    const row = plans.rows[0];
    if (!row) return;
    const completed = await merge.execute({ planId: String(row['id']) });
    await this.repairDefault({
      retiredLocalId: completed.sourceAccountId,
      survivorId: completed.targetAccountId
    });
  }

  async repairDefault(input: { retiredLocalId: string; survivorId: string }): Promise<void> {
    const { retiredLocalId, survivorId } = input;
    const current = (
      await this.db.query('SELECT account_id FROM identity_local_defaults WHERE singleton=1')
    ).rows[0];
    if (!current || String(current['account_id']) !== retiredLocalId) return;
    const now = this.now().toISOString();
    await this.db.coordinate('identity-merge', async () => {
      await this.db.transaction([
        {
          sql: 'UPDATE identity_local_defaults SET account_id=? WHERE singleton=1 AND account_id=?',
          params: [survivorId, retiredLocalId]
        },
        {
          sql: "UPDATE identity_account_credentials SET password_hash='unusable:local-default',updated_at=? WHERE account_id=? AND password_hash LIKE 'unusable:%'",
          params: [now, survivorId]
        },
        {
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.claim.default_repair','account',?,?,?)",
          params: [
            survivorId,
            survivorId,
            JSON.stringify({ from: retiredLocalId, to: survivorId }),
            now
          ]
        }
      ]);
    });
  }

  async importClaimedAccount(
    input: ClaimedAccountImport
  ): Promise<{ accountId: string; created: boolean; completed: boolean }> {
    if (!input.accountId) {
      throw new AccountClaimImportError('claim_import_account_required');
    }
    return this.db.coordinate('identity-claim-import', async () => {
      const now = this.now().toISOString();
      const account = (
        await this.db.query('SELECT id,owner_user_id FROM identity_accounts WHERE id=?', [
          input.accountId
        ])
      ).rows[0];
      const statements: SqliteOwnerStatement[] = [];
      let created = false;
      if (input.localOwner) {
        const owner = (
          await this.db.query(
            `SELECT u.id FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id
           WHERE u.id=? AND u.tenant_id=? AND u.status='active' AND t.kind='personal'`,
            [input.localOwner.userId, input.localOwner.tenantId]
          )
        ).rows[0];
        if (
          !owner ||
          (account?.['owner_user_id'] && account['owner_user_id'] !== input.localOwner.userId)
        ) {
          throw new AccountClaimImportError('claim_import_unsupported');
        }
      }

      if (!account) {
        created = true;
        statements.push(
          {
            sql: "INSERT INTO identity_accounts(id,authentication_mode,status,created_at) VALUES (?,'account','active',?)",
            params: [input.accountId, now]
          },
          {
            sql: "INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash,version,created_at,updated_at) VALUES (?,?,?,'unusable:claimed-import',1,?,?)",
            params: [
              input.accountId,
              input.email ?? `claim.${input.accountId}@claim.invalid`,
              input.displayName ?? 'claimed',
              now,
              now
            ]
          }
        );
      } else if (
        (
          await this.db.query(
            'SELECT 1 AS c FROM identity_account_credentials WHERE account_id=?',
            [input.accountId]
          )
        ).rows.length === 0
      ) {
        statements.push({
          sql: "INSERT INTO identity_account_credentials(account_id,email,display_name,password_hash,version,created_at,updated_at) VALUES (?,?,?,'unusable:claimed-import',1,?,?)",
          params: [
            input.accountId,
            input.email ?? `claim.${input.accountId}@claim.invalid`,
            input.displayName ?? 'claimed',
            now,
            now
          ]
        });
      }

      // Owner completeness: fill only what is missing, never re-point an
      // existing owner (the same never-overwrite rule as bootstrap).
      let completed = Boolean(account && account['owner_user_id']);
      if (!completed && input.localOwner) {
        statements.push(
          {
            sql: 'UPDATE identity_accounts SET owner_user_id=? WHERE id=? AND owner_user_id IS NULL',
            params: [input.localOwner.userId, input.accountId],
            expectRows: 1
          },
          {
            sql: "INSERT INTO identity_account_memberships(id,user_id,account_id,tenant_id,status,created_at) VALUES (?,?,?,?,'linked',?)",
            params: [
              newEntityId(),
              input.localOwner.userId,
              input.accountId,
              input.localOwner.tenantId,
              now
            ]
          }
        );
        completed = true;
      }
      if (!completed) {
        const tenantId = newEntityId();
        const userId = newEntityId();
        const email = input.email ?? `claim.${input.accountId}@claim.invalid`;
        statements.push(
          {
            sql: "INSERT INTO identity_tenants(id,name,kind,status,created_at) VALUES (?,?,'personal','active',?)",
            params: [tenantId, 'claimed', now]
          },
          {
            sql: "INSERT INTO identity_users(id,tenant_id,email,display_name,status,password_hash,password_change_required,created_at,updated_at) VALUES (?,?,?,?,'active','unusable:account',0,?,?)",
            params: [userId, tenantId, email, input.displayName ?? 'claimed', now, now]
          },
          {
            sql: "INSERT INTO identity_account_memberships(id,user_id,account_id,tenant_id,status,created_at) VALUES (?,?,?,?,'linked',?)",
            params: [newEntityId(), userId, input.accountId, tenantId, now]
          },
          {
            sql: 'UPDATE identity_accounts SET owner_user_id=? WHERE id=? AND owner_user_id IS NULL',
            params: [userId, input.accountId],
            expectRows: 1
          },
          {
            sql: "INSERT INTO identity_user_roles(user_id,role_id) VALUES (?,(SELECT id FROM identity_roles WHERE code='tenant_admin' AND deleted=0))",
            params: [userId],
            expectRows: 1
          },
          {
            sql: "UPDATE identity_users SET roles=COALESCE((SELECT json_group_array(code) FROM (SELECT r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id=ur.role_id WHERE ur.user_id=? ORDER BY r.code)),'[]') WHERE id=?",
            params: [userId, userId]
          }
        );
        completed = true;
      }

      if (input.session) {
        const deviceKeyHash = input.session.deviceKey
          ? hashSessionToken(input.session.deviceKey)
          : null;
        const existingDevice = (
          await this.db.query(
            'SELECT id FROM identity_login_devices WHERE account_id=? ORDER BY first_login_at LIMIT 1',
            [input.accountId]
          )
        ).rows[0];
        let deviceId: string;
        if (existingDevice) {
          deviceId = String(existingDevice['id']);
        } else {
          deviceId = newEntityId();
          statements.push({
            sql: 'INSERT INTO identity_login_devices(id,account_id,key_hash,user_agent,first_ip,last_ip,first_login_at,last_login_at,last_seen_at,is_primary) VALUES (?,?,?,?,?,?,?,?,?,1)',
            params: [
              deviceId,
              input.accountId,
              deviceKeyHash,
              input.session.userAgent ?? 'claim-import',
              input.session.ip ?? null,
              input.session.ip ?? null,
              now,
              now,
              now
            ]
          });
          if (deviceKeyHash) {
            statements.push({
              sql: "INSERT INTO identity_device_credential_generations(id,device_id,generation,key_hash,issued_at,expires_at,issued_via,retired_at) VALUES (?,?,1,?,?,NULL,'claim-import',NULL)",
              params: [newEntityId(), deviceId, deviceKeyHash, now]
            });
          }
        }
        statements.push({
          sql: "INSERT INTO identity_account_sessions(id,account_id,credential_version,token_hash,remember_me,expires_at,ip,user_agent,device_id,authenticated_by,created_at) VALUES (?,?,1,?,0,?,?,?,?,'claim-import',?)",
          params: [
            newEntityId(),
            input.accountId,
            hashSessionToken(input.session.token),
            input.session.expiresAt,
            input.session.ip ?? null,
            input.session.userAgent ?? 'claim-import',
            deviceId,
            now
          ]
        });
      }

      statements.push({
        sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',?,'account.claim.import','account',?,?,?)",
        params: [
          input.accountId,
          input.accountId,
          JSON.stringify({ attestedBy: input.attestedBy, created, completed }),
          now
        ]
      });
      await this.db.transaction(statements);
      return { accountId: input.accountId, created, completed };
    });
  }
}

/**
 * PG twins of the write faces. `repairDefault` only (ruling §二.3): the cloud
 * `/execute` speaks about two CLOUD identity rows, so materializing a desktop
 * account into the cloud has no consumer. `importClaimedAccount` therefore
 * refuses with `claim_import_unsupported` — recorded in the unfinished
 * bucket, never silently faked.
 */
export class PgAccountClaimWrites implements AccountClaimWritePort {
  constructor(
    private readonly pool: Pool,
    private readonly now: () => Date = () => new Date()
  ) {}

  async repairDefault(input: { retiredLocalId: string; survivorId: string }): Promise<void> {
    const { retiredLocalId, survivorId } = input;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<{ account_id: string }>(
        'SELECT account_id FROM identity_local_defaults WHERE singleton FOR UPDATE'
      );
      const row = current.rows[0];
      if (!row || row.account_id !== retiredLocalId) {
        await client.query('COMMIT');
        return;
      }
      const now = this.now().toISOString();
      await client.query(
        'UPDATE identity_local_defaults SET account_id=$1 WHERE singleton AND account_id=$2',
        [survivorId, retiredLocalId]
      );
      await client.query(
        "UPDATE identity_account_credentials SET password_hash='unusable:local-default',updated_at=$1 WHERE account_id=$2 AND password_hash LIKE 'unusable:%'",
        [now, survivorId]
      );
      await client.query(
        "INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES ('',NULL,'account',$1,'account.claim.default_repair','account',$1,$2,$3)",
        [survivorId, JSON.stringify({ from: retiredLocalId, to: survivorId }), now]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async importClaimedAccount(
    input: ClaimedAccountImport
  ): Promise<{ accountId: string; created: boolean; completed: boolean }> {
    void input;
    throw new AccountClaimImportError('claim_import_unsupported');
  }
}
