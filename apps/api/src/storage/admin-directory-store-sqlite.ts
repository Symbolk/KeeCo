import {
  accountBudgetTotals,
  decimalToPicos,
  formatPicos,
  MonthlyBudgetError,
  type BudgetRow
} from '@keeco/usage';
import type { SqliteDatabase } from '@keeco/storage/local';
import type { AdminDirectoryStore, AdminUserDirectoryStore } from './admin-directory-store.js';
import type { LoginEventFilter } from './login-event-reader.js';
import type { SqliteBudgetStorage, SqliteBudgetTransaction } from './budget-store-sqlite.js';
import { SqliteOrganizationTeams } from './organization-team-store-sqlite.js';
export class SqliteAdminDirectory implements AdminDirectoryStore {
  private constructor(private readonly budget: SqliteBudgetStorage) {}
  static async open(budget: SqliteBudgetStorage) {
    await budget.database.migrate('management-directory', 1, [
      {
        sql: `CREATE TABLE login_events(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,account_id TEXT NOT NULL DEFAULT '',email TEXT NOT NULL DEFAULT '',outcome TEXT NOT NULL,method TEXT NOT NULL,surface TEXT NOT NULL,reason TEXT NOT NULL DEFAULT '',ip TEXT,user_agent TEXT NOT NULL DEFAULT '',request_id TEXT NOT NULL DEFAULT '',failure_count INTEGER NOT NULL DEFAULT 0,remaining_attempts INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL)`
      },
      { sql: 'CREATE INDEX login_events_tenant_time ON login_events(tenant_id,created_at,id)' },
      {
        sql: `CREATE TABLE billing_provider_bills(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES identity_tenants(id),provider TEXT NOT NULL,amount_cents TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL)`
      }
    ]);
    return new SqliteAdminDirectory(budget);
  }
  private get db(): SqliteDatabase {
    return this.budget.database;
  }
  async tenantKind(id: string) {
    const row = (await this.db.query('SELECT kind FROM identity_tenants WHERE id=?', [id])).rows[0];
    return row ? String(row.kind) : undefined;
  }
  async accountId(tenantId: string, userId: string) {
    const row = (
      await this.db.query(
        `SELECT m.account_id FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked' JOIN identity_accounts a ON a.id=m.account_id WHERE u.tenant_id=? AND u.id=? AND u.status<>'deleted'`,
        [tenantId, userId]
      )
    ).rows[0];
    return row ? String(row.account_id) : null;
  }
  async changeMember(
    tenantId: string,
    userId: string,
    operation: 'delete' | 'suspend' | 'restore'
  ) {
    return this.budget.transaction(tenantId, async (tx) => {
      const row = (
        await this.db.query('SELECT status FROM identity_users WHERE id=? AND tenant_id=?', [
          userId,
          tenantId
        ])
      ).rows[0];
      if (!row) return false;
      if (operation === 'suspend' && row.status !== 'active') return false;
      if (
        operation === 'restore' &&
        row.status !== 'suspended' &&
        !(row.status === 'invited' && (await this.accountId(tenantId, userId)) !== null)
      )
        return false;
      if (operation === 'delete' && row.status === 'deleted') return true;
      tx.statements.push({
        sql: 'UPDATE identity_users SET status=?,updated_at=? WHERE id=? AND tenant_id=? AND status=?',
        params: [
          operation === 'delete' ? 'deleted' : operation === 'suspend' ? 'suspended' : 'active',
          new Date().toISOString(),
          userId,
          tenantId,
          String(row.status)
        ],
        expectRows: 1
      });
      return true;
    });
  }
  async providerBills(tenantId: string) {
    return (
      await this.db.query(
        'SELECT id,provider,amount_cents,status FROM billing_provider_bills WHERE tenant_id=? ORDER BY created_at DESC,id LIMIT 50',
        [tenantId]
      )
    ).rows;
  }
  teamRows(tenantId: string, id?: string) {
    return new SqliteOrganizationTeams(this.budget).teamRows(null, tenantId, id);
  }
  quota(tenantId: string) {
    return this.budget.transaction(tenantId, async (tx) => tx.get('tenant', tenantId));
  }
  private affiliations(tx: SqliteBudgetTransaction, userId: string) {
    const teams = tx.list('team').filter((t) => !t.deleted);
    const links = tx
      .list('member')
      .filter((m) => m.user_id === userId && teams.some((t) => t.id === m.team_id))
      .sort((a, b) => String(a.team_id).localeCompare(String(b.team_id)));
    const primary = links.find((m) => m.is_primary);
    const linked = links.map((m) => teams.find((t) => t.id === m.team_id)!);
    return { teams, links, linked, primary };
  }
  async users(tenantId: string, query: Parameters<AdminUserDirectoryStore['users']>[1]) {
    return this.budget.transaction(tenantId, async (tx) => {
      const where =
        "tenant_id=? AND status<>'deleted' AND (?='' OR status=?) AND (?='' OR instr(lower(email),lower(?))>0 OR instr(lower(display_name),lower(?))>0)";
      const params = [
        tenantId,
        query.status,
        query.status,
        query.search,
        query.search,
        query.search
      ];
      const [count, page] = await this.db.transaction([
        { sql: 'SELECT count(*) AS n FROM identity_users WHERE ' + where, params },
        {
          sql:
            'SELECT * FROM identity_users WHERE ' +
            where +
            ' ORDER BY created_at DESC,id LIMIT ? OFFSET ?',
          params: [...params, query.limit ?? -1, query.offset]
        }
      ]);
      const data: Record<string, unknown>[] = [];
      for (const user of page!.rows) {
        const { teams, links, linked } = this.affiliations(tx, String(user.id));
        const primary = links.find((m) => m.is_primary);
        const leaf = linked.find((t) => t.id === primary?.team_id) ?? linked[0];
        const path: string[] = [];
        const seen = new Set<string>();
        let current: BudgetRow | undefined = leaf;
        while (current && !seen.has(current.id) && path.length < 8) {
          path.unshift(current.name);
          seen.add(current.id);
          const parent: string | null = current.parent_team_id;
          current = teams.find((t) => t.id === parent);
        }
        const membership = (
          await this.db.query(
            "SELECT created_at FROM identity_account_memberships WHERE tenant_id=? AND user_id=? AND status='linked'",
            [tenantId, String(user.id)]
          )
        ).rows[0];
        const last = query.canReadLogins
          ? (
              await this.db.query(
                "SELECT max(created_at) AS at FROM login_events WHERE tenant_id=? AND user_id=? AND outcome='success'",
                [tenantId, String(user.id)]
              )
            ).rows[0]?.at
          : null;
        data.push({
          ...user,
          roles: JSON.parse(String(user.roles)),
          password_change_required: Boolean(user.password_change_required),
          team_id: leaf?.id ?? null,
          team_name: leaf?.name ?? null,
          team_path: path.length ? path.join(' / ') : null,
          joined_at: membership?.created_at ?? null,
          last_login_at: last ?? null
        });
      }
      return { data, total: Number(count!.rows[0]!.n) };
    });
  }
  async members(tenantId: string, month: string, defaultTokens: string, defaultCost: string) {
    return this.budget.transaction(tenantId, async (tx) => {
      const users = (
        await this.db.query(
          "SELECT u.*,bs.account_id FROM identity_users u LEFT JOIN billing_account_subjects bs ON bs.user_id=u.id AND bs.tenant_id=u.tenant_id WHERE u.tenant_id=? AND u.status<>'deleted' ORDER BY u.created_at,u.id",
          [tenantId]
        )
      ).rows;
      const hasKeys = !!(
        await this.db.query(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='gateway_api_keys'"
        )
      ).rows.length;
      const result: BudgetRow[] = [];
      for (const user of users) {
        const userId = String(user.id),
          accountId = user.account_id ? String(user.account_id) : null;
        const { linked, primary } = this.affiliations(tx, userId);
        const primaryTeam = linked.find((t) => t.id === primary?.team_id);
        const chain = (await this.budget.execute(tx, 'teamAncestors', [userId, tenantId])).rows;
        const inheritedTokens = chain.find(
          (t) => BigInt(t.member_monthly_token_limit) > 0n
        )?.member_monthly_token_limit;
        const inheritedCost = chain.find(
          (t) => decimalToPicos(t.member_monthly_cost_limit) > 0n
        )?.member_monthly_cost_limit;
        let policy: BudgetRow | undefined;
        let conflict = false;
        try {
          policy = accountId
            ? await this.budget.accountPolicy(tx, tenantId, accountId)
            : tx.get('policy', JSON.stringify([tenantId, 'user', userId]));
        } catch (error) {
          if (
            !(error instanceof MonthlyBudgetError) ||
            error.code !== 'billing_legacy_policy_conflict'
          )
            throw error;
          conflict = true;
        }
        const customTokens =
          policy?.status === 'active' && BigInt(policy.token_limit) > 0n
            ? BigInt(policy.token_limit) + BigInt(policy.temporary_allowance_tokens)
            : null;
        const customCost =
          policy?.status === 'active' && decimalToPicos(policy.cost_limit) > 0n
            ? decimalToPicos(policy.cost_limit) + decimalToPicos(policy.temporary_allowance_cost)
            : null;
        const baseTokens = customTokens ?? BigInt(inheritedTokens ?? defaultTokens),
          baseCost = customCost ?? decimalToPicos(inheritedCost ?? defaultCost);
        const periods = accountId
          ? await this.budget.accountRows(tx, tenantId, accountId, month)
          : tx
              .list('period')
              .filter(
                (r) => r.subject_type === 'user' && r.subject_id === userId && r.month === month
              );
        const own = periods.find((r) => r.subject_type === 'account') ?? periods[0];
        const totals = accountBudgetTotals(periods);
        const tokens = own ? BigInt(own.token_limit) : baseTokens,
          cost = own ? decimalToPicos(own.cost_limit) : baseCost;
        const keyCount = hasKeys
          ? Number(
              (
                await this.db.query(
                  "SELECT count(*) AS n FROM gateway_api_keys WHERE tenant_id=? AND user_id=? AND NOT deleted AND status='active' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)",
                  [tenantId, userId, new Date().toISOString()]
                )
              ).rows[0]!.n
            )
          : null;
        result.push({
          ...user,
          roles: JSON.parse(String(user.roles)),
          team_ids: linked.map((t) => t.id),
          team_names: linked.map((t) => t.name),
          primary_team_id: primaryTeam?.id ?? null,
          primary_team_name: primaryTeam?.name ?? null,
          quota_tokens: tokens.toString(),
          quota_cost: formatPicos(cost),
          token_source:
            own && tokens !== baseTokens
              ? 'period'
              : customTokens !== null
                ? 'custom'
                : inheritedTokens !== undefined
                  ? 'team'
                  : 'tenant',
          cost_source:
            own && cost !== baseCost
              ? 'period'
              : customCost !== null
                ? 'custom'
                : inheritedCost !== undefined
                  ? 'team'
                  : 'tenant',
          used_tokens: totals.usedTokens.toString(),
          used_cost: formatPicos(totals.usedCost),
          warning_thresholds: policy?.status === 'active' ? policy.warning_thresholds : null,
          overage_policy: policy?.status === 'active' ? policy.overage_policy : null,
          quota_conflict: conflict,
          api_key_count: keyCount
        });
      }
      return result;
    });
  }
  async loginEvents(tenantId: string, filter: LoginEventFilter) {
    const params: (string | number)[] = [tenantId],
      where = ['tenant_id=?'];
    for (const key of ['method', 'outcome', 'surface', 'user_id'] as const)
      if (filter[key] !== undefined) {
        params.push(filter[key]!);
        where.push(key + '=?');
      }
    if (filter.search !== undefined) {
      params.push(filter.search);
      where.push('instr(lower(email),lower(?))>0');
    }
    if (filter.from) {
      params.push(filter.from);
      where.push('created_at>=?');
    }
    if (filter.to) {
      params.push(filter.to);
      where.push('created_at<=?');
    }
    const sort = ['created_at', 'email', 'method', 'outcome'].includes(filter.sort)
        ? filter.sort
        : 'created_at',
      order = filter.order === 'ASC' ? 'ASC' : 'DESC';
    const [count, page] = await this.db.transaction([
      { sql: 'SELECT count(*) AS n FROM login_events WHERE ' + where.join(' AND '), params },
      {
        sql: `SELECT * FROM login_events WHERE ${where.join(' AND ')} ORDER BY ${sort} ${order},id ${order} LIMIT ? OFFSET ?`,
        params: [...params, filter.pageSize, (filter.page - 1) * filter.pageSize]
      }
    ]);
    return { data: page!.rows, total: Number(count!.rows[0]!.n) };
  }
}
