import { newEntityId } from '@keeco/ids';
import { permissionDigest, permissionSource } from '@keeco/plugins/builtin/permissions';
import type { IdentityAuthentication } from '@keeco/identity';
import { toolUserArguments, type RunRecord, type RunStore } from '@keeco/agent-runtime/portable';
import type {
  SqliteDriverPort,
  SqliteDriverStatement as SqliteStatement
} from '@keeco/storage/driver';
type PermissionRuns = Pick<RunStore, 'getRun' | 'listCalls'> &
  Partial<
    Pick<import('@keeco/agent-runtime/portable').SqliteRunStore, 'decideApprovalWithAuthorization'>
  >;
type ExecutorSource = (tenants: string[]) => Promise<{ key: string; name: string }[]>;
type RememberInput = Parameters<NonNullable<CapabilityPermissionStorage['remember']>>[0];
type SqliteDatabase = Pick<SqliteDriverPort, 'query' | 'transaction' | 'coordinate' | 'migrate'>;
import type {
  CapabilityPermissionStorage,
  CapabilityAuthorizationScope,
  CapabilityAuthorizationRecord,
  CapabilitySettingMode
} from './capability-permissions-core.js';

/** Storage only. Grant semantics and runtime checks remain in CapabilityPermissions. */
export class SqliteCapabilityPermissionStorage implements CapabilityPermissionStorage {
  private constructor(
    private readonly db: SqliteDatabase,
    private readonly runs: PermissionRuns,
    private readonly installedExecutors?: ExecutorSource
  ) {}
  static async open(db: SqliteDatabase, runs: PermissionRuns, installedExecutors?: ExecutorSource) {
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
    if (version <= 2)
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
    if (version <= 3)
      await db.migrate('capability-permissions', 3, [
        {
          script: true,
          sql: `
      ALTER TABLE account_capability_settings RENAME TO legacy_account_capability_settings;
      CREATE TABLE account_capability_settings (
        account_id TEXT NOT NULL REFERENCES identity_accounts(id), executor_key TEXT NOT NULL,
        capability TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
        revision INTEGER NOT NULL, authorization_scope TEXT,
        mode TEXT NOT NULL CHECK(mode IN ('unset','allow','deny')), migrated_from TEXT,
        updated_at TEXT NOT NULL, PRIMARY KEY(account_id,executor_key,capability));
      INSERT INTO account_capability_settings
        SELECT account_id,'builtin:assistant',capability,CASE WHEN mode='ask' THEN 0 ELSE enabled END,revision,authorization_scope,
          CASE WHEN mode='ask' THEN 'unset' ELSE COALESCE(mode,CASE WHEN enabled=1 THEN 'allow' ELSE 'deny' END) END,
          'account:agents',updated_at FROM legacy_account_capability_settings;
      ALTER TABLE account_capability_setting_events RENAME TO legacy_account_capability_setting_events;
      CREATE TABLE account_capability_setting_events (
        id TEXT PRIMARY KEY, account_id TEXT NOT NULL, capability TEXT NOT NULL,
        enabled INTEGER NOT NULL, revision INTEGER NOT NULL, authorization_scope TEXT,
        created_at TEXT NOT NULL, mode TEXT CHECK(mode IN ('ask','unset','allow','deny')),
        executor_key TEXT NOT NULL);
      INSERT INTO account_capability_setting_events SELECT *, 'account:agents' FROM legacy_account_capability_setting_events;
      CREATE TABLE capability_task_delegations (
        id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES agent_runs(id),executor_key TEXT NOT NULL,
        capability TEXT NOT NULL,scope TEXT NOT NULL,settings_revision INTEGER NOT NULL,
        policy_revision INTEGER NOT NULL,source_call_id TEXT NOT NULL,created_at TEXT NOT NULL,
        UNIQUE(run_id,executor_key,capability));
    `
        }
      ]);
    if (version <= 4)
      await db.migrate('capability-permissions', 4, [
        {
          script: true,
          sql: `
      CREATE TABLE capability_run_refusals (
        id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES agent_runs(id),executor_key TEXT NOT NULL,
        capability TEXT NOT NULL,settings_revision INTEGER NOT NULL,policy_revision INTEGER NOT NULL,
        source_call_id TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(run_id,executor_key,capability));
    `
        }
      ]);
    if (version <= 5)
      await db.migrate('capability-permissions', 5, [
        {
          script: true,
          sql: `
      CREATE TABLE capability_authorization_records (
        id TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES identity_accounts(id),run_id TEXT NOT NULL REFERENCES agent_runs(id),
        call_id TEXT NOT NULL,capability TEXT NOT NULL,executor_key TEXT NOT NULL,basis TEXT NOT NULL CHECK(basis='task-full-access'),
        revision INTEGER NOT NULL,created_at TEXT NOT NULL,UNIQUE(run_id,call_id,executor_key,revision,basis));
      CREATE INDEX capability_authorization_records_owner ON capability_authorization_records(account_id,executor_key,created_at DESC);
    `
        }
      ]);
    await db.migrate('capability-permissions', 6, [
      {
        script: true,
        sql: `
      CREATE TABLE capability_permission_decisions (
        run_id TEXT NOT NULL REFERENCES agent_runs(id),call_id TEXT NOT NULL,principal_id TEXT NOT NULL,
        request_digest TEXT NOT NULL,offer_digest TEXT NOT NULL,task_only INTEGER NOT NULL,
        authorization_id TEXT NOT NULL,revision INTEGER NOT NULL,created_at TEXT NOT NULL,
        PRIMARY KEY(run_id,call_id));
    `
      }
    ]);
    return new SqliteCapabilityPermissionStorage(db, runs, installedExecutors);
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
  async settings(accountId: string, ids: string[], executorKey = 'builtin:assistant') {
    if (!ids.length) return [];
    const rows = (
      await this.db.query(
        `SELECT * FROM account_capability_settings WHERE account_id=? AND executor_key=? AND capability IN (${ids.map(() => '?').join(',')})`,
        [accountId, executorKey, ...ids]
      )
    ).rows;
    return rows.map((r) => ({
      capability: String(r.capability),
      migrated_from: r.migrated_from === null ? null : String(r.migrated_from),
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
    mode: CapabilitySettingMode = enabled ? 'allow' : 'deny',
    executorKey = 'builtin:assistant'
  ) {
    return this.db.coordinate(`capability-settings:${accountId}`, async () => {
      verify();
      const now = new Date().toISOString();
      const statements: SqliteStatement[] = [];
      for (const item of updates) {
        const scope = item.scope ? JSON.stringify(item.scope) : null;
        statements.push(
          {
            sql: `INSERT INTO account_capability_settings(account_id,capability,enabled,revision,authorization_scope,updated_at,mode,executor_key)
          SELECT ?,?,?,?,?,?,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM account_capability_settings WHERE account_id=? AND capability=? AND revision=? AND executor_key=?)
          ON CONFLICT(account_id,executor_key,capability) DO UPDATE SET enabled=excluded.enabled,revision=excluded.revision,
            authorization_scope=excluded.authorization_scope,updated_at=excluded.updated_at,mode=excluded.mode,migrated_from=NULL
          WHERE account_capability_settings.revision=excluded.revision-1 RETURNING revision`,
            params: [
              accountId,
              item.capability,
              Number(enabled),
              item.revision + 1,
              scope,
              now,
              mode,
              executorKey,
              item.revision,
              accountId,
              item.capability,
              item.revision,
              executorKey
            ],
            expectRows: 1
          },
          {
            sql: 'INSERT INTO account_capability_setting_events(id,account_id,capability,enabled,revision,authorization_scope,created_at,mode,executor_key) VALUES(?,?,?,?,?,?,?,?,?)',
            params: [
              newEntityId(),
              accountId,
              item.capability,
              Number(enabled),
              item.revision + 1,
              scope,
              now,
              mode,
              executorKey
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
  async executors(tenants: string[]) {
    return (await this.installedExecutors?.(tenants)) ?? [];
  }
  /** Called once the local installation authority is ready, before serving requests. */
  async migrateNativeExecutors() {
    if (!this.installedExecutors) return;
    const previous = (
      await this.db.query(
        "SELECT version FROM keeco_schema_versions WHERE domain='capability-native-executor-snapshot'"
      )
    ).rows[0];
    if (previous) return;
    const accounts = (
      await this.db
        .query(`SELECT DISTINCT s.account_id,u.tenant_id FROM legacy_account_capability_settings s
      JOIN identity_accounts a ON a.id=s.account_id JOIN identity_users u ON u.id=a.owner_user_id`)
    ).rows;
    const statements: SqliteStatement[] = [];
    for (const account of accounts) {
      for (const executor of await this.installedExecutors([String(account.tenant_id)])) {
        if (!executor.key.startsWith('agent:')) continue;
        statements.push({
          sql: `INSERT INTO account_capability_settings(account_id,executor_key,capability,enabled,revision,authorization_scope,mode,migrated_from,updated_at)
          SELECT account_id,?,capability,CASE WHEN mode='ask' THEN 0 ELSE enabled END,revision,authorization_scope,
          CASE WHEN mode='ask' THEN 'unset' ELSE COALESCE(mode,CASE WHEN enabled=1 THEN 'allow' ELSE 'deny' END) END,'account:agents',updated_at
          FROM legacy_account_capability_settings WHERE account_id=? ON CONFLICT(account_id,executor_key,capability) DO NOTHING`,
          params: [executor.key, String(account.account_id)]
        });
      }
    }
    await this.db.migrate('capability-native-executor-snapshot', 1, statements);
  }
  // This fresh local authority has no historical per-agent grants. New grants
  // are the account settings above, shared by the UI and runtime.
  async list(_accountId: string) {
    return [];
  }
  getRun(id: string) {
    return this.runs.getRun(id);
  }
  async automationConsent(
    run: Parameters<NonNullable<CapabilityPermissionStorage['automationConsent']>>[0]
  ) {
    const tables = await this.db.query(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('automation_runs','automation_executions')"
    );
    if (tables.rows.length !== 2) return null;
    const row = (
      await this.db.query(
        `SELECT a.facts FROM automation_runs a JOIN automation_executions e ON e.occurrence_id=a.id
      WHERE json_extract(e.record,'$.nativeRunId')=? AND a.tenant_id=? AND a.owner_user_id=? AND json_extract(a.facts,'$.run.status')='running'`,
        [run.id, run.tenantId, run.input.principal?.subject.id ?? '']
      )
    ).rows[0];
    return row ? (JSON.parse(String(row.facts)) as { input: unknown; prepared: unknown }) : null;
  }
  async recordBasis(accountId: string, record: CapabilityAuthorizationRecord) {
    await this.db.query(
      `INSERT INTO capability_authorization_records(id,account_id,run_id,call_id,capability,executor_key,basis,revision,created_at)
      VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(run_id,call_id,executor_key,revision,basis) DO NOTHING`,
      [
        record.id,
        accountId,
        record.runId,
        record.callId,
        record.capability,
        record.executorKey,
        record.basis,
        record.revision,
        record.createdAt
      ]
    );
  }
  async records(accountId: string, executorKey: string): Promise<CapabilityAuthorizationRecord[]> {
    const result = await this.db.query(
      `SELECT id,run_id AS runId,call_id AS callId,capability,executor_key AS executorKey,basis,revision,created_at AS createdAt
      FROM capability_authorization_records WHERE account_id=? AND executor_key=? ORDER BY created_at DESC LIMIT 100`,
      [accountId, executorKey]
    );
    return result.rows as unknown as CapabilityAuthorizationRecord[];
  }
  async refused(
    runId: string,
    executorKey: string,
    capability: string,
    settingsRevision: number,
    policyRevision: number
  ) {
    return (
      (
        await this.db.query(
          'SELECT 1 FROM capability_run_refusals WHERE run_id=? AND executor_key=? AND capability=? AND settings_revision=? AND policy_revision=?',
          [runId, executorKey, capability, settingsRevision, policyRevision]
        )
      ).rows.length > 0
    );
  }
  async refuse(input: Parameters<NonNullable<CapabilityPermissionStorage['refuse']>>[0]) {
    await this.db.query(
      `INSERT INTO capability_run_refusals(id,run_id,executor_key,capability,settings_revision,policy_revision,source_call_id,created_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
      settings_revision=excluded.settings_revision,policy_revision=excluded.policy_revision,source_call_id=excluded.source_call_id`,
      [
        input.id,
        input.runId,
        input.executorKey,
        input.capability,
        input.settingsRevision,
        input.policyRevision,
        input.callId,
        new Date().toISOString()
      ]
    );
  }
  async taskGrant(runId: string, executorKey: string, capability: string) {
    const row = (
      await this.db.query(
        'SELECT * FROM capability_task_delegations WHERE run_id=? AND executor_key=? AND capability=?',
        [runId, executorKey, capability]
      )
    ).rows[0];
    return row
      ? {
          scope: JSON.parse(String(row.scope)),
          settingsRevision: Number(row.settings_revision),
          policyRevision: Number(row.policy_revision)
        }
      : null;
  }

  private async priorDecision(input: RememberInput) {
    const row = (
      await this.db.query(
        `SELECT authorization_id,revision FROM capability_permission_decisions
      WHERE run_id=? AND call_id=? AND principal_id=? AND request_digest=? AND offer_digest=? AND task_only=?`,
        [
          input.run.id,
          input.callId,
          input.principal.subject.id,
          input.digest,
          input.offerDigest,
          input.taskOnly ? 1 : 0
        ]
      )
    ).rows[0];
    return row ? { id: String(row.authorization_id), revision: Number(row.revision) } : null;
  }

  private async grantStatements(
    input: RememberInput,
    current: RunRecord,
    tool: string,
    args: Record<string, unknown>
  ) {
    const { run, callId, digest, principal, taskOnly } = input;
    const now = new Date().toISOString();
    const offer = await input.offer(current, tool, args);
    if (
      !offer ||
      permissionDigest(offer) !== input.offerDigest ||
      offer.scope.kind !== 'resources' ||
      (taskOnly ? !offer.canAllowTask : !offer.canRemember)
    )
      throw new Error('permission_offer_changed');
    const identity = await this.identity(permissionSource(principal));
    const revision = (offer.settingsRevision ?? 0) + 1;
    const existing = taskOnly
      ? (
          await this.db.query(
            'SELECT id FROM capability_task_delegations WHERE run_id=? AND executor_key=? AND capability=?',
            [run.id, offer.executorKey, offer.capability]
          )
        ).rows[0]
      : undefined;
    const id = existing ? String(existing.id) : newEntityId();
    const statements: SqliteStatement[] = [];
    if (taskOnly)
      statements.push(
        {
          sql: `INSERT INTO capability_task_delegations(id,run_id,executor_key,capability,scope,settings_revision,policy_revision,source_call_id,created_at)
          VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
          scope=excluded.scope,settings_revision=excluded.settings_revision,policy_revision=excluded.policy_revision,source_call_id=excluded.source_call_id`,
          params: [
            id,
            run.id,
            offer.executorKey,
            offer.capability,
            JSON.stringify(offer.scope),
            offer.settingsRevision ?? 0,
            current.approvalPolicy?.revision ?? 0,
            callId,
            now
          ]
        },
        {
          sql: `SELECT 1 WHERE COALESCE((SELECT revision FROM account_capability_settings WHERE account_id=? AND executor_key=? AND capability=?),0)=?`,
          params: [
            identity.accountId,
            offer.executorKey,
            offer.capability,
            offer.settingsRevision ?? 0
          ],
          expectRows: 1
        }
      );
    else {
      const scope = JSON.stringify({
        contextIds: offer.scope.contextIds,
        ...(offer.scope.contractDigests
          ? { contractDigests: [...offer.scope.contractDigests] }
          : {}),
        ...(offer.scope.definitionDigest ? { definitionDigest: offer.scope.definitionDigest } : {})
      });
      statements.push(
        {
          sql: `INSERT INTO account_capability_settings(account_id,executor_key,capability,enabled,revision,authorization_scope,mode,updated_at)
            VALUES(?,?,?,1,?,?,'allow',?) ON CONFLICT(account_id,executor_key,capability) DO UPDATE SET
            enabled=1,revision=excluded.revision,authorization_scope=excluded.authorization_scope,mode='allow',migrated_from=NULL,updated_at=excluded.updated_at
            WHERE account_capability_settings.revision=excluded.revision-1 RETURNING revision`,
          params: [identity.accountId, offer.executorKey, offer.capability, revision, scope, now],
          expectRows: 1
        },
        {
          sql: `INSERT INTO account_capability_setting_events(id,account_id,executor_key,capability,enabled,revision,authorization_scope,mode,created_at)
            VALUES(?,?,?,?,1,?,?,'allow',?)`,
          params: [
            id,
            identity.accountId,
            offer.executorKey,
            offer.capability,
            revision,
            scope,
            now
          ]
        }
      );
    }
    statements.push({
      sql: `INSERT INTO capability_permission_decisions(run_id,call_id,principal_id,request_digest,offer_digest,task_only,authorization_id,revision,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
      params: [
        run.id,
        callId,
        principal.subject.id,
        digest,
        input.offerDigest,
        taskOnly ? 1 : 0,
        id,
        taskOnly ? 1 : revision,
        now
      ]
    });
    return { authorization: { id, revision: taskOnly ? 1 : revision }, statements };
  }

  async reject(input: import('./capability-permissions-core.js').CapabilityRejectionInput) {
    const { run, callId, digest, principal } = input;
    await this.identity(permissionSource(principal));
    const statements = async (
      current: RunRecord,
      tool: string,
      args: Record<string, unknown>
    ): Promise<SqliteStatement[]> => {
      const value = await input.refusal(current, tool, args);
      return value
        ? [
            {
              sql: `INSERT INTO capability_run_refusals(id,run_id,executor_key,capability,settings_revision,policy_revision,source_call_id,created_at)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
        settings_revision=excluded.settings_revision,policy_revision=excluded.policy_revision,source_call_id=excluded.source_call_id`,
              params: [
                value.id,
                value.runId,
                value.executorKey,
                value.capability,
                value.settingsRevision,
                value.policyRevision,
                value.callId,
                new Date().toISOString()
              ]
            }
          ]
        : [];
    };
    if ((await this.runs.listCalls(run.id)).some((call) => call.id === callId)) {
      if (!this.runs.decideApprovalWithAuthorization)
        throw new Error('permission_rejection_unavailable');
      const result = await this.runs.decideApprovalWithAuthorization(
        {
          runId: run.id,
          callId,
          requestDigest: digest,
          decision: 'rejected',
          principal,
          now: new Date()
        },
        async (current, call, outcome) =>
          outcome === 'decided'
            ? statements(current, call.capabilityId, toolUserArguments(call.input))
            : []
      );
      if (result.outcome === 'rejected') throw new Error('permission_request_stale');
      return;
    }
    await this.db.coordinate(`agent-run:${run.id}`, async () => {
      const current = await this.runs.getRun(run.id);
      if (
        !current ||
        current.status !== 'running' ||
        current.barrier.active ||
        current.input.principal?.subject.id !== principal.subject.id ||
        current.tenantId !== principal.tenantId ||
        current.workspaceId !== principal.workspaceId
      )
        throw new Error('permission_request_stale');
      const row = (
        await this.db.query('SELECT * FROM agent_run_tool_approvals WHERE run_id=? AND call_id=?', [
          run.id,
          callId
        ])
      ).rows[0];
      const now = new Date().toISOString();
      if (
        !row ||
        row.status !== 'pending' ||
        row.arguments_digest !== digest ||
        String(row.expires_at) <= now
      )
        throw new Error('permission_request_stale');
      const refusal = await statements(
        current,
        String(row.tool_name),
        JSON.parse(String(row.arguments_json ?? '{}'))
      );
      await this.db.transaction([
        ...refusal,
        {
          sql: `UPDATE agent_run_tool_approvals SET status='rejected',decided_at=?,decided_by=?
        WHERE run_id=? AND call_id=? AND status='pending' AND arguments_digest=? AND expires_at>? RETURNING call_id`,
          params: [now, principal.subject.id, run.id, callId, digest, now],
          expectRows: 1
        }
      ]);
    });
  }

  async remember(input: RememberInput) {
    const { run, callId, digest, principal } = input;
    await this.identity(permissionSource(principal));
    const legacy = (await this.runs.listCalls(run.id)).find((call) => call.id === callId);
    if (legacy) {
      if (!this.runs.decideApprovalWithAuthorization)
        throw new Error('persistent_permission_unavailable');
      let authorization: { id: string; revision: number } | undefined;
      const decision = await this.runs.decideApprovalWithAuthorization(
        {
          runId: run.id,
          callId,
          requestDigest: digest,
          decision: 'approved',
          principal,
          now: new Date()
        },
        async (current, call, outcome) => {
          if (outcome === 'duplicate') {
            authorization = (await this.priorDecision(input)) ?? undefined;
            if (!authorization) throw new Error('permission_request_stale');
            return [];
          }
          const prepared = await this.grantStatements(
            input,
            current,
            call.capabilityId,
            toolUserArguments(call.input)
          );
          authorization = prepared.authorization;
          return prepared.statements;
        }
      );
      if (!authorization || !['decided', 'duplicate'].includes(decision.outcome))
        throw new Error('permission_request_stale');
      return authorization;
    }
    return this.db.coordinate(`agent-run:${run.id}`, async () => {
      const current = await this.runs.getRun(run.id);
      if (
        !current ||
        current.status !== 'running' ||
        current.barrier.active ||
        current.input.principal?.subject.id !== principal.subject.id ||
        current.tenantId !== principal.tenantId ||
        current.workspaceId !== principal.workspaceId
      )
        throw new Error('permission_request_stale');
      const row = (
        await this.db.query('SELECT * FROM agent_run_tool_approvals WHERE run_id=? AND call_id=?', [
          run.id,
          callId
        ])
      ).rows[0];
      const now = new Date().toISOString();
      if (
        !row ||
        row.status !== 'pending' ||
        row.arguments_digest !== digest ||
        String(row.expires_at) <= now
      ) {
        if (
          row?.status === 'approved' &&
          row.decided_by === principal.subject.id &&
          row.arguments_digest === digest
        ) {
          const prior = await this.priorDecision(input);
          if (prior) return prior;
        }
        throw new Error('permission_request_stale');
      }
      const prepared = await this.grantStatements(
        input,
        current,
        String(row.tool_name),
        JSON.parse(String(row.arguments_json ?? '{}'))
      );
      const statements: SqliteStatement[] = [
        {
          sql: `UPDATE agent_run_tool_approvals SET status='approved',decided_at=?,decided_by=?
          WHERE run_id=? AND call_id=? AND arguments_digest=? AND status='pending' AND expires_at>?
          AND EXISTS(SELECT 1 FROM agent_runs r WHERE r.id=? AND r.status='running'
            AND json_extract(r.barrier,'$.active')=0 AND COALESCE(json_extract(r.approval_policy,'$.revision'),0)=?) RETURNING call_id`,
          params: [
            now,
            principal.subject.id,
            run.id,
            callId,
            digest,
            now,
            run.id,
            current.approvalPolicy?.revision ?? 0
          ],
          expectRows: 1
        }
      ];
      await this.db.transaction([...statements, ...prepared.statements]);
      return prepared.authorization;
    });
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
