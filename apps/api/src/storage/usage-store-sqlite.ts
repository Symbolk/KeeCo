import {
  receiptAmount,
  resolveReceiptAttribution,
  validateReservedReceipt,
  formatPicos
} from '@keeco/usage';
import type { SqliteBudgetStorage } from './budget-store-sqlite.js';
import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase } from '@keeco/storage/local';
import {
  serializeOutboxEvent,
  deserializeOutboxEvent,
  summarize,
  type UsageStore,
  type UsageEventInput,
  type UsageEventRecord,
  type UsageRange,
  type UsageOutboxStore,
  type UsageOutboxEntry
} from '@keeco/usage';

/** Receipts keyed by the shared (tenant, request) billing identity. Only the
 * shared reconciliation rules can complete an uncertain reserved receipt. */
export class SqliteUsageStore implements UsageStore {
  private constructor(
    readonly database: SqliteDatabase,
    private readonly budget?: SqliteBudgetStorage
  ) {}
  static async open(database: SqliteDatabase, budget?: SqliteBudgetStorage) {
    await database.migrate('usage-ledger', 1, [
      {
        sql: `CREATE TABLE usage_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,
        tenant_id TEXT NOT NULL,request_id TEXT NOT NULL,created_at TEXT NOT NULL,record TEXT NOT NULL CHECK(json_valid(record)),UNIQUE(tenant_id,request_id))`
      },
      { sql: 'CREATE INDEX usage_events_tenant_time ON usage_events(tenant_id,created_at,seq)' },
      {
        sql: `CREATE TABLE usage_outbox(id TEXT PRIMARY KEY,event TEXT NOT NULL CHECK(json_valid(event)),attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,next_attempt_at TEXT NOT NULL,created_at TEXT NOT NULL,lease_token TEXT)`
      },
      { sql: 'CREATE INDEX usage_outbox_due ON usage_outbox(next_attempt_at,id)' }
    ]);
    return new SqliteUsageStore(database, budget);
  }
  async record(input: UsageEventInput): Promise<{ outcome: 'recorded' | 'duplicate' }> {
    if (this.budget)
      return this.budget.transaction(input.tenantId, async (tx) => {
        const reservation = tx.get(
          'reservation',
          JSON.stringify([input.tenantId, input.requestId])
        );
        const subject = (
          await this.database.query(
            `SELECT s.account_id,t.kind FROM billing_account_subjects s JOIN identity_tenants t ON t.id=s.tenant_id WHERE s.tenant_id=? AND s.user_id=?`,
            [input.tenantId, input.subjectUserId ?? null]
          )
        ).rows[0];
        const accountId = reservation?.account_id ?? (subject ? String(subject.account_id) : null);
        const fundingKind =
          reservation?.funding_kind ??
          (subject ? (subject.kind === 'personal' ? 'account' : 'enterprise') : null);
        const fundingOwner =
          reservation?.funding_owner_id ??
          (subject
            ? subject.kind === 'personal'
              ? String(subject.account_id)
              : input.tenantId
            : null);
        let directProviderBelongsToSubject = false;
        if (input.billingMode === 'provider-direct') {
          const provider = (
            await this.database.query(
              "SELECT owner_user_id FROM model_catalog_entries WHERE entity='provider' AND id=? AND tenant_id=?",
              [input.providerId ?? null, input.tenantId]
            )
          ).rows[0];
          if (provider?.owner_user_id) {
            const binding = (
              await this.database.query(
                'SELECT account_id FROM billing_account_subjects WHERE tenant_id=? AND user_id=?',
                [input.tenantId, String(provider.owner_user_id)]
              )
            ).rows[0];
            directProviderBelongsToSubject =
              accountId !== null
                ? binding?.account_id === accountId
                : provider.owner_user_id === input.subjectUserId;
          }
        }
        const attribution = resolveReceiptAttribution(input, {
          reserved: !!reservation,
          accountId,
          fundingSource:
            fundingKind && fundingOwner ? { kind: fundingKind, ownerId: fundingOwner } : null,
          directProviderBelongsToSubject
        });
        const previousRow = (
          await this.database.query(
            'SELECT record,created_at FROM usage_events WHERE tenant_id=? AND request_id=?',
            [input.tenantId, input.requestId]
          )
        ).rows[0];
        const previous = previousRow ? decodeRecord(previousRow) : null;
        if (reservation && previous) validateReservedReceipt(input, previous);
        const amount = receiptAmount(input);
        const replace = !!reservation && previous?.costDecimal == null && amount !== null;
        const recorded = !previous || replace;
        if (recorded) {
          const event = {
            ...input,
            ...attribution,
            id: previous?.id ?? input.id,
            costDecimal: amount === null ? null : formatPicos(amount)
          };
          tx.statements.push({
            sql: `INSERT INTO usage_events(id,tenant_id,request_id,created_at,record) VALUES(?,?,?,?,?)
          ON CONFLICT(tenant_id,request_id) DO UPDATE SET record=excluded.record`,
            params: [
              event.id,
              input.tenantId,
              input.requestId,
              previous?.createdAt ?? new Date().toISOString(),
              JSON.stringify(serializeOutboxEvent(event))
            ]
          });
        }
        const receipt = recorded ? input : previous!;
        await this.budget!.service.settleReceiptInTransaction(tx, {
          tenantId: input.tenantId,
          requestId: input.requestId,
          userId: receipt.subjectUserId ?? null,
          currency: receipt.currency ?? null,
          tokens: BigInt(receipt.usage.totalTokens),
          cost: receiptAmount(receipt) === null ? null : formatPicos(receiptAmount(receipt)!)
        });
        return { outcome: recorded ? 'recorded' : 'duplicate' };
      });
    const result = await this.database.query(
      `INSERT INTO usage_events(id,tenant_id,request_id,created_at,record)
      VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,request_id) DO NOTHING`,
      [
        input.id,
        input.tenantId,
        input.requestId,
        new Date().toISOString(),
        JSON.stringify(serializeOutboxEvent(input))
      ]
    );
    return { outcome: result.changes ? 'recorded' : 'duplicate' };
  }
  /** A captured sequence bounds the population while new calls finish. Callers
   * requiring a correction-consistent snapshot hold the budget transaction. */
  async *scan(tenantId: string | null, range?: UsageRange): AsyncGenerator<UsageEventRecord> {
    const high = Number(
      (await this.database.query('SELECT coalesce(max(seq),0) AS n FROM usage_events')).rows[0]!.n
    );
    let after = 0;
    for (;;) {
      const rows = (
        await this.database.query(
          `SELECT seq,created_at,record FROM usage_events
        WHERE seq>?1 AND seq<=?2 AND (?3 IS NULL OR tenant_id=?3)
          AND (?4 IS NULL OR created_at>=?4) AND (?5 IS NULL OR created_at<?5) ORDER BY seq LIMIT 256`,
          [after, high, tenantId, range?.from ?? null, range?.to ?? null]
        )
      ).rows;
      if (!rows.length) return;
      for (const row of rows) {
        yield decodeRecord(row);
      }
      after = Number(rows.at(-1)!.seq);
    }
  }
  async list(tenantId: string, range?: UsageRange) {
    const rows: UsageEventRecord[] = [];
    for await (const row of this.scan(tenantId, range)) rows.push(row);
    return rows;
  }
  async totals(tenantId: string, range?: UsageRange) {
    return summarize(await this.list(tenantId, range));
  }
}

export class SqliteUsageOutbox implements UsageOutboxStore {
  constructor(private readonly database: SqliteDatabase) {}
  async enqueue(event: UsageEventInput, now: string) {
    await this.database.query(
      'INSERT INTO usage_outbox(id,event,next_attempt_at,created_at) VALUES(?,?,?,?)',
      [newEntityId(), JSON.stringify(serializeOutboxEvent(event)), now, now]
    );
  }
  async claimDue(limit: number, now: string, leaseMs: number): Promise<UsageOutboxEntry[]> {
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000 ||
      !Number.isSafeInteger(leaseMs) ||
      leaseMs < 1
    )
      throw Error('invalid_usage_claim');
    const lease = newEntityId();
    const deadline = new Date(Date.parse(now) + leaseMs).toISOString();
    const result = await this.database.transaction([
      {
        sql: `UPDATE usage_outbox SET next_attempt_at=?,lease_token=?
      WHERE id IN(SELECT id FROM usage_outbox WHERE next_attempt_at<=? ORDER BY id LIMIT ?)
      RETURNING id,event,attempts,last_error,next_attempt_at,created_at,lease_token`,
        params: [deadline, lease, now, limit]
      }
    ]);
    return result[0]!.rows.map((row) => ({
      id: String(row.id),
      event: deserializeOutboxEvent(JSON.parse(String(row.event))),
      attempts: Number(row.attempts),
      lastError: row.last_error as string | null,
      nextAttemptAt: String(row.next_attempt_at),
      createdAt: String(row.created_at),
      leaseToken: String(row.lease_token)
    }));
  }
  async markDelivered(id: string, leaseToken?: string) {
    if (!leaseToken) throw Error('usage_outbox_lease_required');
    await this.database.query('DELETE FROM usage_outbox WHERE id=? AND lease_token=?', [
      id,
      leaseToken
    ]);
  }
  async markFailed(
    id: string,
    attempts: number,
    error: string,
    nextAttemptAt: string,
    leaseToken?: string
  ) {
    if (!leaseToken) throw Error('usage_outbox_lease_required');
    await this.database.query(
      'UPDATE usage_outbox SET attempts=?,last_error=?,next_attempt_at=?,lease_token=NULL WHERE id=? AND lease_token=?',
      [attempts, error, nextAttemptAt, id, leaseToken]
    );
  }
  async pendingCount() {
    return Number((await this.database.query('SELECT count(*) AS n FROM usage_outbox')).rows[0]!.n);
  }
}

function decodeRecord(row: Record<string, unknown>): UsageEventRecord {
  const event = deserializeOutboxEvent(JSON.parse(String(row.record)));
  return {
    ...event,
    subjectUserId: event.subjectUserId ?? null,
    modelCatalogId: event.modelCatalogId ?? null,
    routeId: event.routeId ?? null,
    providerId: event.providerId ?? null,
    errorCode: event.errorCode ?? null,
    costMicros: event.costMicros ?? null,
    currency: event.currency ?? null,
    createdAt: String(row.created_at)
  };
}
