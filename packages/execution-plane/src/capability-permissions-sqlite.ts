import { newEntityId } from '@keeco/ids';
import type { IdentityAuthentication } from '@keeco/identity';
import { toolUserArguments, type RunStore } from '@keeco/agent-runtime/portable';
import type {
  SqliteDriverPort,
  SqliteDriverStatement as SqliteStatement
} from '@keeco/storage/driver';
type SqliteDatabase = Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>;
import type {
  CapabilityPermissionStorage,
  CapabilityAuthorizationScope,
  CapabilitySettingMode
} from './capability-permissions-core.js';

/** Storage only. Grant semantics and runtime checks remain in CapabilityPermissions. */
export class SqliteCapabilityPermissionStorage implements CapabilityPermissionStorage {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly runs: Pick<RunStore, 'getRun' | 'listCalls'>
  ) {}
  static async open(db: SqliteDatabase, runs: Pick<RunStore, 'getRun' | 'listCalls'>) {
    const version = Number(
      (
        await db.query('SELECT version FROM keeco_schema_versions WHERE domain=?', [
          'capability-permissions'
        ])
      ).rows[0]?.version ?? 0
    );
    if (version <= 1)
      await db.migrate('capability-permissions', 1, [
        {
          script: true,
          sql: `
      CREATE TABLE account_capability_settings (
        account_id TEXT NOT NULL REFERENCES identity_accounts(id), capability TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision INTEGER NOT NULL,
        authorization_scope TEXT, updated_at TEXT NOT NULL,
        PRIMARY KEY(account_id,capability));
      CREATE TABLE account_capability_setting_events (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, capability TEXT NOT NULL,
        enabled INTEGER NOT NULL, revision INTEGER NOT NULL, authorization_scope TEXT,
        created_at TEXT NOT NULL);
    `
        }
      ]);
    await db.migrate('capability-permissions', 2, [
      {
        script: true,
        sql: `
      ALTER TABLE account_capability_settings ADD COLUMN mode TEXT CHECK(mode IN ('ask','allow','deny'));
      ALTER TABLE account_capability_setting_events ADD COLUMN mode TEXT CHECK(mode IN ('ask','allow','deny'));
      UPDATE account_capability_settings SET mode=CASE WHEN enabled=1 THEN 'allow' ELSE 'deny' END;
      UPDATE account_capability_setting_events SET mode=CASE WHEN enabled=1 THEN 'allow' ELSE 'deny' END;
    `
      }
    ]);
    return new SqliteCapabilityPermissionStorage(db, runs);
  }
  async identity(source: IdentityAuthentication) {
    // Local authority only: no enterprise discovery or implicit federation. The
    // user subject is server-derived; account-session proofs are rechecked.
    const accountSession = typeof source !== 'string';
    const rows = (
      await this.db.query(
        `SELECT a.id AS account_id,u.id,u.tenant_id,u.display_name AS name
      FROM identity_local_defaults d JOIN identity_accounts a ON a.id=d.account_id AND a.status='active'
      JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
      JOIN identity_tenants t ON t.id=u.tenant_id AND t.status='active'
      JOIN identity_account_memberships m ON m.account_id=a.id AND m.user_id=u.id AND m.tenant_id=t.id AND m.status='linked'
      WHERE ${
        accountSession
          ? `a.id=? AND EXISTS (SELECT 1 FROM identity_account_sessions s
        JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
        WHERE s.account_id=a.id AND s.id=? AND s.revoked_at IS NULL AND s.expires_at>?
        AND NOT EXISTS(SELECT 1 FROM identity_login_devices ld WHERE ld.id=s.device_id AND ld.blocked_at IS NOT NULL))`
          : 'u.id=?'
      }`,
        accountSession ? [source.accountId, source.sessionId, new Date().toISOString()] : [source]
      )
    ).rows;
    if (rows.length !== 1) throw new Error('account_authentication_required');
    const row = rows[0]!;
    return {
      accountId: String(row.account_id),
      contexts: [
        {
          id: String(row.id),
          tenantId: String(row.tenant_id),
          name: String(row.name),
          kind: 'personal' as const,
          state: 'active' as const,
          requiresEnterpriseAuthentication: false
        }
      ]
    };
  }
  async settings(accountId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = (
      await this.db.query(
        `SELECT * FROM account_capability_settings WHERE account_id=? AND capability IN (${ids.map(() => '?').join(',')})`,
        [accountId, ...ids]
      )
    ).rows;
    return rows.map((r) => ({
      capability: String(r.capability),
      enabled: r.enabled === 1,
      mode: r.mode as CapabilitySettingMode | null,
      revision: Number(r.revision),
      authorization_scope: r.authorization_scope
        ? (JSON.parse(String(r.authorization_scope)) as CapabilityAuthorizationScope)
        : null
    }));
  }
  async policies(_ids: string[], tenants: string[]) {
    if (tenants.length) throw new Error('local_enterprise_authority_unavailable');
    return [];
  }
  async updateSettings(
    accountId: string,
    updates: { capability: string; revision: number; scope: CapabilityAuthorizationScope | null }[],
    enabled: boolean,
    verify: () => void,
    mode: CapabilitySettingMode = enabled ? 'allow' : 'deny'
  ) {
    return this.db.coordinate(`capability-settings:${accountId}`, async () => {
      verify();
      const now = new Date().toISOString();
      const statements: SqliteStatement[] = [];
      for (const item of updates) {
        const scope = item.scope ? JSON.stringify(item.scope) : null;
        statements.push(
          {
            sql: `INSERT INTO account_capability_settings(account_id,capability,enabled,revision,authorization_scope,updated_at,mode)
          SELECT ?,?,?,?,?,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM account_capability_settings WHERE account_id=? AND capability=? AND revision=?)
          ON CONFLICT(account_id,capability) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision,
            authorization_scope=excluded.authorization_scope,updated_at=excluded.updated_at,mode=excluded.mode
          WHERE account_capability_settings.revision=excluded.revision-1 RETURNING revision`,
            params: [
              accountId,
              item.capability,
              Number(enabled),
              item.revision + 1,
              scope,
              now,
              mode,
              item.revision,
              accountId,
              item.capability,
              item.revision
            ],
            expectRows: 1
          },
          {
            sql: 'INSERT INTO account_capability_setting_events(id,account_id,capability,enabled,revision,authorization_scope,created_at,mode) VALUES(?,?,?,?,?,?,?,?)',
            params: [
              newEntityId(),
              accountId,
              item.capability,
              Number(enabled),
              item.revision + 1,
              scope,
              now,
              mode
            ]
          }
        );
      }
      await this.db.transaction(statements);
      return {
        changes: updates.map((i) => ({
          capability: i.capability,
          enabled,
          mode,
          revision: i.revision + 1
        }))
      };
    });
  }
  async executors(_tenants: string[]) {
    return [];
  }
  // This fresh local authority has no historical per-agent grants. New grants
  // are the account settings above, shared by the UI and runtime.
  async list(_accountId: string) {
    return [];
  }
  getRun(id: string) {
    return this.runs.getRun(id);
  }
  async approvedCall(runId: string, callId: string) {
    const row = (
      await this.db.query(
        `SELECT tool_name,arguments_json,decided_by,status FROM agent_run_tool_approvals WHERE run_id=? AND call_id=?`,
        [runId, callId]
      )
    ).rows[0];
    if (row)
      return row.status === 'approved'
        ? {
            tool: String(row.tool_name),
            args: JSON.parse(String(row.arguments_json ?? '{}')) as Record<string, unknown>,
            decidedBy: row.decided_by === null ? null : String(row.decided_by)
          }
        : null;
    const call = (await this.runs.listCalls(runId)).find((c) => c.id === callId);
    return call?.approval?.status === 'approved'
      ? {
          tool: call.capabilityId,
          args: toolUserArguments(call.input),
          decidedBy: call.approval.decidedBy
        }
      : null;
  }
}
