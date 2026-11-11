import { decimalToPicos, formatPicos, type BudgetRow } from '@keeco/usage';
import type {
  OrganizationTeamStore,
  OrganizationTeamOperation
} from './organization-team-store.js';
import type { SqliteBudgetStorage, SqliteBudgetTransaction } from './budget-store-sqlite.js';
export class SqliteOrganizationTeams implements OrganizationTeamStore<SqliteBudgetTransaction> {
  readonly budget;
  constructor(private readonly storage: SqliteBudgetStorage) {
    this.budget = storage.service;
  }
  transaction<T>(tenantId: string, work: (tx: SqliteBudgetTransaction) => Promise<T>) {
    return this.storage.transaction(tenantId, work);
  }
  private verifyName(tx: SqliteBudgetTransaction, row: BudgetRow) {
    if (
      tx
        .list('team')
        .some(
          (other) =>
            other.id !== row.id &&
            !other.deleted &&
            other.name === row.name &&
            other.parent_team_id === row.parent_team_id
        )
    )
      throw Object.assign(Error('Team name already exists'), { constraint: 'teams_sibling_name' });
  }
  async update(
    tx: SqliteBudgetTransaction,
    id: string,
    tenantId: string,
    changes: Record<string, unknown>
  ) {
    if (tx.tenantId !== tenantId) throw Error('organization_scope_mismatch');
    const row = tx.get('team', id);
    if (!row) throw Error('team_missing');
    for (const key of Object.keys(changes))
      if (
        ![
          'name',
          'status',
          'description',
          'parent_team_id',
          'monthly_token_limit',
          'monthly_cost_limit',
          'member_monthly_token_limit',
          'member_monthly_cost_limit'
        ].includes(key)
      )
        throw Error('invalid_team_field');
    const updated = { ...row, ...changes, updated_at: new Date().toISOString() };
    this.verifyName(tx, updated);
    tx.save('team', id, updated);
  }
  async teamRows(
    tx: SqliteBudgetTransaction | null,
    tenantId: string,
    id?: string
  ): Promise<BudgetRow[]> {
    if (!tx) return this.transaction(tenantId, (inner) => this.teamRows(inner, tenantId, id));
    const users = (
      await this.storage.database.query(
        "SELECT id,status FROM identity_users WHERE tenant_id=? AND status<>'deleted'",
        [tenantId]
      )
    ).rows;
    return tx
      .list('team')
      .filter((t) => !t.deleted && (!id || t.id === id))
      .sort(
        (a, b) =>
          String(a.created_at).localeCompare(String(b.created_at)) ||
          String(a.id).localeCompare(String(b.id))
      )
      .map((team) => {
        const members = new Set(
          tx
            .list('member')
            .filter((m) => m.team_id === team.id)
            .map((m) => m.user_id)
        );
        const included = users.filter((u) => members.has(u.id));
        return {
          ...team,
          member_count: included.length,
          active_count: included.filter((u) => u.status === 'active').length
        };
      });
  }
  async execute(
    tx: SqliteBudgetTransaction,
    operation: OrganizationTeamOperation,
    values: unknown[]
  ): Promise<{ rows: BudgetRow[]; rowCount: number | null }> {
    if (!tx.active || tx.database !== this.storage.database)
      throw Error('foreign_or_closed_organization_transaction');
    const [a, b, c, d, e, f] = values;
    const now = new Date().toISOString();
    const result = (...rows: (BudgetRow | undefined)[]) => ({
      rows: rows.filter((r): r is BudgetRow => !!r),
      rowCount: rows.filter(Boolean).length
    });
    const team = (id: unknown) => {
      const row = tx.get('team', String(id));
      return row && !row.deleted ? row : undefined;
    };
    const members = () => tx.list('member');
    const memberKey = (teamId: unknown, userId: unknown) => JSON.stringify([teamId, userId]);
    switch (operation) {
      case 'organizationLock':
        if (a !== 'org-sync:' + tx.tenantId) throw Error('organization_scope_mismatch');
        return result();
      case 'budgetLock':
        if (a !== tx.tenantId) throw Error('organization_scope_mismatch');
        return result();
      case 'parents':
        return result(...tx.list('team').filter((t) => !t.deleted));
      case 'getTeam':
      case 'existsTeam':
        return result(team(a));
      case 'audit':
        tx.statements.push({
          sql: "INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at) VALUES(?,?,?,'team',?,?,?)",
          params: [String(b), String(c), String(d), String(e), String(f), now]
        });
        return result();
      case 'insertTeam': {
        const row = {
          id: a,
          tenant_id: b,
          name: c,
          created_by: d,
          parent_team_id: e,
          status: 'active',
          deleted: false,
          description: '',
          monthly_token_limit: '0',
          monthly_cost_limit: '0',
          member_monthly_token_limit: '0',
          member_monthly_cost_limit: '0',
          created_at: now,
          updated_at: now
        };
        this.verifyName(tx, row);
        return result(tx.save('team', String(a), row));
      }
      case 'cycleDay':
      case 'hasPolicy':
        return result(tx.get('tenant', String(a)));
      case 'descendants': {
        const ids = new Set([String(a)]);
        for (let changed = true; changed;) {
          changed = false;
          for (const row of tx.list('team'))
            if (!row.deleted && ids.has(row.parent_team_id) && !ids.has(row.id)) {
              ids.add(row.id);
              changed = true;
            }
        }
        return result(...Array.from(ids, (id) => ({ id })));
      }
      case 'primaryMembers':
        return result(
          ...Array.from(
            new Set(
              members()
                .filter((m) => m.is_primary && (a as string[]).includes(m.team_id))
                .map((m) => m.user_id)
            ),
            (user_id) => ({ user_id })
          )
        );
      case 'refreshTeamLimits': {
        const teams = tx.list('team').filter((t) => !t.deleted && t.status === 'active');
        for (const leaf of teams.filter((t) => (c as string[]).includes(t.id))) {
          const chain: BudgetRow[] = [];
          const seen = new Set<string>();
          let current: BudgetRow | undefined = leaf;
          while (current && !seen.has(current.id)) {
            seen.add(current.id);
            chain.push(current);
            const parent: string | null = current.parent_team_id;
            current = teams.find((t) => t.id === parent);
          }
          const policy = tx.get('policy', JSON.stringify([a, 'team', leaf.id]));
          const tokens =
            policy?.status === 'active' && BigInt(policy.token_limit) > 0n
              ? BigInt(policy.token_limit) + BigInt(policy.temporary_allowance_tokens)
              : BigInt(
                  chain.find((t) => BigInt(t.monthly_token_limit) > 0n)?.monthly_token_limit ?? '0'
                );
          const cost =
            policy?.status === 'active' && decimalToPicos(policy.cost_limit) > 0n
              ? decimalToPicos(policy.cost_limit) + decimalToPicos(policy.temporary_allowance_cost)
              : decimalToPicos(
                  chain.find((t) => decimalToPicos(t.monthly_cost_limit) > 0n)
                    ?.monthly_cost_limit ?? '0'
                );
          const key = JSON.stringify([a, 'team', leaf.id, b]);
          const previous = tx.get('period', key);
          if (previous)
            tx.save('period', key, {
              ...previous,
              token_limit: tokens.toString(),
              cost_limit: formatPicos(cost),
              updated_at: now
            });
        }
        return result();
      }
      case 'hasDependents':
        return result(
          members().some((m) => m.team_id === a) ||
            tx.list('team').some((t) => !t.deleted && t.parent_team_id === a)
            ? { exists: true }
            : undefined
        );
      case 'deleteTeam': {
        const row = team(a);
        if (row) tx.save('team', String(a), { ...row, deleted: true, updated_at: now });
        return result();
      }
      case 'verifyTeam': {
        const row = team(a);
        return result(row && (c || row.status === 'active') ? row : undefined);
      }
      case 'verifyUsers':
        return result(
          ...(
            await this.storage.database.query(
              'SELECT id,status FROM identity_users WHERE tenant_id=?',
              [String(b)]
            )
          ).rows
            .filter((u) => (a as string[]).includes(String(u.id)) && (c || u.status === 'active'))
            .sort((x, y) => String(x.id).localeCompare(String(y.id)))
        );
      case 'deleteMember': {
        const key = memberKey(a, b);
        const row = tx.get('member', key);
        if (row) tx.delete('member', key);
        return result(row);
      }
      case 'clearPrimary':
        for (const m of members())
          if (m.user_id === b && m.team_id !== c && m.is_primary)
            tx.save('member', memberKey(m.team_id, m.user_id), { ...m, is_primary: false });
        return result();
      case 'upsertMember': {
        const key = memberKey(a, b);
        const previous = tx.get('member', key);
        return result(
          tx.save('member', key, {
            ...previous,
            tenant_id: tx.tenantId,
            team_id: a,
            user_id: b,
            role: !previous || f ? c : previous.role,
            added_by: d,
            is_primary: Boolean(e || previous?.is_primary),
            created_at: previous?.created_at ?? now
          })
        );
      }
      case 'detachSync': {
        const key = memberKey(b, c);
        const row = tx.get('member', key);
        if (row) tx.save('member', key, { ...row, sync_source: null });
        return result();
      }
    }
  }
}
