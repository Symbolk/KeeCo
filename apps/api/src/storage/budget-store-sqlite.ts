import { applyDomainMigrations } from '@keeco/storage/driver';
import type { SqliteDatabase, SqliteStatement } from '@keeco/storage/local';
import {
  MonthlyBudgetEngine,
  MonthlyBudgetError,
  decimalToPicos,
  formatPicos,
  deserializeOutboxEvent,
  type BudgetStorage,
  type BudgetOperation,
  type BudgetRow
} from '@keeco/usage';

type Entity = 'tenant' | 'period' | 'policy' | 'reservation' | 'team' | 'member' | 'rate';
export class SqliteBudgetTransaction {
  active = true;
  readonly dirty = new Map<string, { entity: Entity; key: string; record: BudgetRow }>();
  readonly statements: SqliteStatement[] = [];
  readonly removed = new Map<string, { entity: Entity; key: string }>();
  constructor(
    readonly database: SqliteDatabase,
    readonly tenantId: string,
    readonly rows: Map<string, { entity: Entity; key: string; record: BudgetRow }>
  ) {}
  key(entity: Entity, key: string) {
    return JSON.stringify([entity, key]);
  }
  get(entity: Entity, key: string) {
    return this.rows.get(this.key(entity, key))?.record;
  }
  list(entity: Entity) {
    return Array.from(this.rows.values())
      .filter((r) => r.entity === entity)
      .map((r) => r.record);
  }
  delete(entity: Entity, key: string) {
    const identity = this.key(entity, key);
    this.rows.delete(identity);
    this.dirty.delete(identity);
    this.removed.set(identity, { entity, key });
  }
  save(entity: Entity, key: string, record: BudgetRow) {
    const entry = { entity, key, record };
    const identity = this.key(entity, key);
    this.removed.delete(identity);
    this.rows.set(identity, entry);
    this.dirty.set(identity, entry);
    return record;
  }
}

/** One SQLite owner serializes budget admission, settlement and policy changes.
 * Decimal arithmetic happens in the shared engine or bigint adapter updates;
 * no monetary values pass through SQLite REAL. */
export class SqliteBudgetStorage implements BudgetStorage<SqliteBudgetTransaction> {
  readonly service: MonthlyBudgetEngine<SqliteBudgetTransaction>;
  private constructor(readonly database: SqliteDatabase) {
    this.service = new MonthlyBudgetEngine(this);
  }
  static async open(database: SqliteDatabase) {
    await applyDomainMigrations(database, 'monthly-budget', [
      {
        version: 1,
        statements: [
          {
            sql: `CREATE TABLE monthly_budget_records(entity TEXT NOT NULL,key TEXT NOT NULL,tenant_id TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),PRIMARY KEY(entity,key))`
          },
          {
            sql: 'CREATE INDEX monthly_budget_records_tenant ON monthly_budget_records(tenant_id,entity,key)'
          },
          {
            sql: 'CREATE TABLE monthly_budget_revision(singleton INTEGER PRIMARY KEY CHECK(singleton=1),revision INTEGER NOT NULL)'
          },
          { sql: 'INSERT INTO monthly_budget_revision VALUES(1,0)' },
          {
            sql: 'CREATE TABLE billing_account_subjects(tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,account_id TEXT NOT NULL,PRIMARY KEY(tenant_id,user_id))'
          },
          {
            sql: 'INSERT INTO billing_account_subjects SELECT tenant_id,user_id,account_id FROM identity_account_memberships'
          }
        ]
      },
      {
        version: 2,
        statements: [
          {
            sql: `CREATE TRIGGER billing_account_subject_link AFTER INSERT ON identity_account_memberships BEGIN
        INSERT OR IGNORE INTO billing_account_subjects(tenant_id,user_id,account_id)
        SELECT NEW.tenant_id,NEW.user_id,NEW.account_id FROM identity_users u JOIN identity_tenants t ON t.id=u.tenant_id
        WHERE u.id=NEW.user_id AND u.tenant_id=NEW.tenant_id;
      END`
          },
          {
            sql: `CREATE TRIGGER billing_account_user_link AFTER INSERT ON identity_users BEGIN
        INSERT OR IGNORE INTO billing_account_subjects(tenant_id,user_id,account_id)
        SELECT NEW.tenant_id,NEW.id,m.account_id FROM identity_account_memberships m JOIN identity_tenants t ON t.id=m.tenant_id
        WHERE m.user_id=NEW.id AND m.tenant_id=NEW.tenant_id;
      END`
          },
          {
            sql: `INSERT OR IGNORE INTO billing_account_subjects(tenant_id,user_id,account_id)
        SELECT m.tenant_id,m.user_id,m.account_id FROM identity_account_memberships m
        JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id`
          },
          {
            sql: `UPDATE monthly_budget_records SET record=json_insert(record,
        '$.dispatch_state','untracked','$.reconciliation_state','pending','$.reconciliation_attempts',0,
        '$.reconciliation_next_at',json_extract(record,'$.created_at')) WHERE entity='reservation'`
          }
        ]
      }
    ]);
    return new SqliteBudgetStorage(database);
  }
  private assert(tx: SqliteBudgetTransaction) {
    if (!tx.active || tx.database !== this.database)
      throw Error('foreign_or_closed_budget_transaction');
  }
  async transaction<T>(
    tenantId: string,
    work: (tx: SqliteBudgetTransaction) => Promise<T>
  ): Promise<T> {
    return this.database.coordinate('monthly-budget', async () => {
      const version = Number(
        (
          await this.database.query(
            'SELECT revision FROM monthly_budget_revision WHERE singleton=1'
          )
        ).rows[0]!.revision
      );
      const rows = new Map<string, { entity: Entity; key: string; record: BudgetRow }>();
      let after = '';
      for (;;) {
        const page = (
          await this.database.query(
            `SELECT entity,key,record,entity||char(0)||key AS cursor FROM monthly_budget_records
        WHERE (tenant_id=? OR tenant_id='' OR ?='*') AND entity||char(0)||key>? ORDER BY entity,key LIMIT 256`,
            [tenantId, tenantId, after]
          )
        ).rows;
        if (!page.length) break;
        for (const row of page)
          rows.set(JSON.stringify([row.entity, row.key]), {
            entity: row.entity as Entity,
            key: String(row.key),
            record: JSON.parse(String(row.record))
          });
        after = String(page.at(-1)!.cursor);
      }
      const tx = new SqliteBudgetTransaction(this.database, tenantId, rows);
      try {
        const result = await work(tx);
        if (tx.dirty.size || tx.statements.length || tx.removed.size)
          await this.database.transaction([
            {
              sql: 'UPDATE monthly_budget_revision SET revision=revision+1 WHERE singleton=1 AND revision=?',
              params: [version],
              expectRows: 1
            },
            ...Array.from(tx.dirty.values(), (entry) => ({
              sql: `INSERT INTO monthly_budget_records(entity,key,tenant_id,record) VALUES(?,?,?,?) ON CONFLICT(entity,key) DO UPDATE SET record=excluded.record`,
              params: [
                entry.entity,
                entry.key,
                String(entry.record.tenant_id ?? ''),
                JSON.stringify(entry.record)
              ]
            })),
            ...Array.from(tx.removed.values(), (entry) => ({
              sql: 'DELETE FROM monthly_budget_records WHERE entity=? AND key=?',
              params: [entry.entity, entry.key]
            })),
            ...tx.statements
          ]);
        return result;
      } finally {
        tx.active = false;
      }
    });
  }
  private async records(entity: Entity, key: string) {
    const row = (
      await this.database.query(
        'SELECT record FROM monthly_budget_records WHERE entity=? AND key=?',
        [entity, key]
      )
    ).rows[0];
    return row ? (JSON.parse(String(row.record)) as BudgetRow) : undefined;
  }
  async attribution(tx: SqliteBudgetTransaction, tenantId: string, userId: string) {
    this.assert(tx);
    const row = (
      await this.database.query(
        `SELECT m.account_id,s.account_id AS historical_account,t.kind
      FROM identity_account_memberships m JOIN identity_accounts a ON a.id=m.account_id AND a.status='active'
      JOIN identity_users u ON u.id=m.user_id AND u.tenant_id=m.tenant_id AND u.status='active'
      JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active'
      LEFT JOIN billing_account_subjects s ON s.user_id=m.user_id AND s.tenant_id=m.tenant_id
      WHERE m.user_id=? AND m.tenant_id=? AND m.status='linked'`,
        [userId, tenantId]
      )
    ).rows[0];
    if (!row) throw new MonthlyBudgetError('billing_subject_unavailable', 403);
    if (row.historical_account !== row.account_id)
      throw new MonthlyBudgetError('billing_account_attribution_conflict', 409);
    return {
      accountId: String(row.account_id),
      fundingSource: {
        kind: row.kind === 'personal' ? ('account' as const) : ('enterprise' as const),
        ownerId: row.kind === 'personal' ? String(row.account_id) : tenantId
      }
    };
  }
  async accountPolicy(tx: SqliteBudgetTransaction, tenantId: string, accountId: string) {
    this.assert(tx);
    const own = tx.get('policy', JSON.stringify([tenantId, 'account', accountId]));
    if (own) return own;
    const users = new Set(
      (
        await this.database.query(
          'SELECT user_id FROM billing_account_subjects WHERE tenant_id=? AND account_id=?',
          [tenantId, accountId]
        )
      ).rows.map((r) => String(r.user_id))
    );
    const rows = tx
      .list('policy')
      .filter((r) => r.subject_type === 'user' && users.has(r.subject_id))
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const fields = [
      'token_limit',
      'cost_limit',
      'temporary_allowance_tokens',
      'temporary_allowance_cost',
      'overage_policy',
      'status',
      'warning_thresholds'
    ];
    if (
      rows.some((r) =>
        fields.some((field) => JSON.stringify(r[field]) !== JSON.stringify(rows[0]![field]))
      )
    )
      throw new MonthlyBudgetError('billing_legacy_policy_conflict', 409);
    return rows[0];
  }
  async accountRows(
    tx: SqliteBudgetTransaction,
    tenantId: string,
    accountId: string,
    month: string
  ) {
    this.assert(tx);
    const users = new Set(
      (
        await this.database.query(
          'SELECT user_id FROM billing_account_subjects WHERE tenant_id=? AND account_id=?',
          [tenantId, accountId]
        )
      ).rows.map((r) => String(r.user_id))
    );
    return tx
      .list('period')
      .filter(
        (r) =>
          r.month === month &&
          ((r.subject_type === 'account' && r.subject_id === accountId) ||
            (r.subject_type === 'user' && users.has(r.subject_id)))
      )
      .sort(
        (a, b) =>
          String(a.subject_type).localeCompare(String(b.subject_type)) ||
          String(a.id).localeCompare(String(b.id))
      );
  }
  async execute(
    tx: SqliteBudgetTransaction | null,
    operation: BudgetOperation,
    values: unknown[]
  ): Promise<{ rows: BudgetRow[]; rowCount: number | null }> {
    const [a, b, c, d, e, f, g, h, i, j, k, l, m] = values;
    const result = (...rows: (BudgetRow | undefined)[]) => ({
      rows: rows.filter((row): row is BudgetRow => !!row),
      rowCount: rows.filter(Boolean).length
    });
    const requestKey = (tenant: unknown, request: unknown) => JSON.stringify([tenant, request]);
    if (!tx) {
      if (operation === 'hasTenantPolicy') return result(await this.records('tenant', String(a)));
      if (operation === 'isMigratedTenant') return result(); // This adapter never imports the PostgreSQL legacy schema.
      if (operation === 'receiptPricing')
        return result(await this.records('reservation', requestKey(a, b)));
      throw Error('budget_transaction_required');
    }
    this.assert(tx);
    const reservationById = (id: unknown) => tx.list('reservation').find((row) => row.id === id);
    const saveReservation = (row: BudgetRow) =>
      tx.save('reservation', requestKey(row.tenant_id, row.request_id), row);
    const savePeriod = (row: BudgetRow) =>
      tx.save(
        'period',
        JSON.stringify([row.tenant_id, row.subject_type, row.subject_id, row.month]),
        row
      );
    const now = new Date().toISOString();
    switch (operation) {
      case 'lockTenant':
        if (a !== tx.tenantId) throw Error('budget_tenant_scope_mismatch');
        return result();
      case 'tenantPolicy':
        return result(tx.get('tenant', String(a)));
      case 'teamAncestors': {
        const teams = tx.list('team').filter((t) => !t.deleted && t.status === 'active');
        const leaves = tx
          .list('member')
          .filter((member) => member.user_id === a && member.is_primary);
        const chain: BudgetRow[] = [];
        for (const member of leaves) {
          let team = teams.find((t) => t.id === member.team_id);
          const path: string[] = [];
          while (team && path.length <= 64 && !path.includes(team.id)) {
            path.push(team.id);
            chain.push({ ...team, depth: path.length - 1, path: [...path] });
            team = teams.find((t) => t.id === team!.parent_team_id);
          }
        }
        return result(
          ...chain.sort((x, y) => x.depth - y.depth || String(x.id).localeCompare(String(y.id)))
        );
      }
      case 'activeMembers': {
        const rows = (
          await this.database.query(
            `SELECT u.id FROM identity_users u JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked' WHERE u.tenant_id=? AND u.status='active'`,
            [String(a)]
          )
        ).rows;
        return result(
          ...rows.filter((row) => b == null || (b as string[]).includes(String(row.id)))
        );
      }
      case 'hasReservation':
      case 'reservationForRequest':
      case 'reservationIdentity':
        return result(tx.get('reservation', requestKey(a, b)));
      case 'dispatchState':
      case 'reservationById':
        return result(reservationById(b));
      case 'exchangeRate': {
        const date = new Date(new Date(b as string | Date).getTime() + 8 * 3_600_000)
          .toISOString()
          .slice(0, 10);
        return result(
          tx
            .list('rate')
            .filter(
              (r) => r.base_currency === a && r.quote_currency === 'CNY' && r.rate_date <= date
            )
            .sort((x, y) => String(y.rate_date).localeCompare(String(x.rate_date)))[0]
        );
      }
      case 'insertReservation':
        return result(
          saveReservation({
            id: a,
            tenant_id: b,
            user_id: c,
            request_id: d,
            state: 'reserved',
            currency: e,
            exchange_rate: f,
            estimated_tokens: g,
            estimated_cost: h,
            pricing_snapshot: i ? JSON.parse(String(i)) : null,
            model_catalog_id: j,
            account_id: k,
            funding_kind: l,
            funding_owner_id: m,
            quota_ids: [],
            dispatch_state: 'untracked',
            reconciliation_context: null,
            upstream_request_id: null,
            recovery_receipt: null,
            reconciliation_state: 'pending',
            reconciliation_attempts: 0,
            reconciliation_next_at: new Date(Date.now() + 900_000).toISOString(),
            reconciliation_lease: null,
            reconciliation_lease_until: null,
            reconciliation_error: null,
            reconciled_at: null,
            created_at: now,
            updated_at: now
          })
        );
      case 'subjectPolicy':
        return result(tx.get('policy', JSON.stringify([a, b, c])));
      case 'savePeriodLimits':
      case 'ensurePeriod': {
        const key = JSON.stringify([b, c, d, e]);
        let row = tx.get('period', key);
        if (!row)
          row = {
            id: a,
            tenant_id: b,
            subject_type: c,
            subject_id: d,
            month: e,
            token_limit: f,
            cost_limit: g,
            used_tokens: '0',
            used_cost: '0',
            reserved_tokens: '0',
            reserved_cost: '0',
            created_at: now,
            updated_at: now
          };
        else if (operation === 'savePeriodLimits')
          row = { ...row, token_limit: f, cost_limit: g, updated_at: now };
        return result(savePeriod(row));
      }
      case 'periodForSubject':
        return result(tx.get('period', JSON.stringify([a, b, c, d])));
      case 'reservePeriod': {
        const row = tx.list('period').find((r) => r.id === a);
        if (!row) throw Error('budget_period_missing');
        return result(
          savePeriod({
            ...row,
            reserved_tokens: (BigInt(row.reserved_tokens) + BigInt(String(b))).toString(),
            reserved_cost: formatPicos(
              decimalToPicos(row.reserved_cost) + decimalToPicos(String(c))
            ),
            updated_at: now
          })
        );
      }
      case 'linkReservation': {
        const row = reservationById(a);
        if (!row) throw Error('budget_reservation_missing');
        return result(saveReservation({ ...row, quota_ids: [...row.quota_ids, b] }));
      }
      case 'reservationPeriods': {
        const row = reservationById(a);
        return result(...tx.list('period').filter((period) => row?.quota_ids.includes(period.id)));
      }
      case 'extendReservation': {
        const row = reservationById(a);
        if (!row) throw Error('budget_reservation_missing');
        return result(
          saveReservation({
            ...row,
            estimated_tokens: b,
            estimated_cost: c,
            updated_at: now,
            reconciliation_next_at: new Date(Date.now() + 900_000).toISOString()
          })
        );
      }
      case 'prepareReconciliation': {
        const row = reservationById(a);
        if (!row) throw Error('budget_reservation_missing');
        return result(
          saveReservation({
            ...row,
            dispatch_state: 'prepared',
            reconciliation_context: JSON.parse(String(b))
          })
        );
      }
      case 'receiptForRequest':
      case 'receiptExempt': {
        const row = (
          await this.database.query(
            'SELECT record FROM usage_events WHERE tenant_id=? AND request_id=?',
            [String(a), String(b)]
          )
        ).rows[0];
        if (!row) return result();
        const event = deserializeOutboxEvent(JSON.parse(String(row.record)));
        return result({
          cost_decimal: event.costDecimal ?? null,
          model_catalog_id: event.modelCatalogId ?? null,
          subject_user_id: event.subjectUserId ?? null,
          currency: event.currency ?? null,
          total_tokens: event.usage.totalTokens,
          exempt: false
        });
      }
      case 'markReleased':
      case 'markUncertain':
      case 'finishSettlement':
      case 'finishRelease': {
        const row = reservationById(a);
        if (!row) throw Error('budget_reservation_missing');
        return result(
          saveReservation({
            ...row,
            state:
              operation === 'markUncertain'
                ? 'uncertain'
                : operation === 'finishSettlement'
                  ? 'settled'
                  : 'released',
            ...(operation === 'finishSettlement' ? { actual_tokens: b, actual_cost: c } : {}),
            ...(operation.startsWith('finish')
              ? { reconciliation_state: 'done', reconciled_at: now, reconciliation_error: null }
              : {}),
            updated_at: now
          })
        );
      }
      case 'settlePeriods':
      case 'releasePeriods': {
        const row = reservationById(a);
        if (!row) throw Error('budget_reservation_missing');
        for (const period of tx.list('period').filter((r) => row.quota_ids.includes(r.id)))
          savePeriod({
            ...period,
            reserved_tokens: (BigInt(period.reserved_tokens) - BigInt(String(b))).toString(),
            reserved_cost: formatPicos(
              decimalToPicos(period.reserved_cost) - decimalToPicos(String(c))
            ),
            used_tokens: (BigInt(period.used_tokens) + BigInt(String(d ?? 0))).toString(),
            used_cost: formatPicos(
              decimalToPicos(period.used_cost) + decimalToPicos(String(e ?? 0))
            ),
            updated_at: now
          });
        return result();
      }
      default:
        throw Error('unsupported_budget_operation:' + operation);
    }
  }
}
