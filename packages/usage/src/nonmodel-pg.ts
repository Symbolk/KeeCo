import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { UsageOutboxEntry } from './outbox.js';
import { validateClaim } from './nonmodel-memory.js';
import {
  NonModelUsageError,
  decodeCursor,
  encodeCursor,
  eventFingerprint,
  identifier,
  normalizeNonModelEvent,
  normalizeQuery,
  timestamp,
  type NonModelUsageEvent,
  type NonModelUsageOutboxStore,
  type NonModelUsagePage,
  type NonModelUsagePageQuery,
  type NonModelUsageQuery,
  type NonModelUsageRecord,
  type NonModelUsageStore,
  type NonModelUsageTotals,
  type NonModelWriteResult
} from './nonmodel.js';
interface Row {
  tenant_id: string;
  id: string;
  event: unknown;
  fingerprint: string;
  created_at: Date;
  recorded_at: Date | null;
  attempts: number;
  last_error: string | null;
  next_attempt_at: Date;
  lease_token: string | null;
}
function eventOf(row: Row): NonModelUsageEvent {
  const event = normalizeNonModelEvent(row.event);
  if (
    event.tenantId !== row.tenant_id ||
    event.id !== row.id ||
    eventFingerprint(event) !== row.fingerprint
  )
    throw new NonModelUsageError('unavailable');
  return event;
}
/** Same configured Pool/search_path as model usage; never owns pool shutdown. */
export class PgNonModelUsageLedger implements NonModelUsageStore {
  constructor(private readonly nonModelPool: Pool) {}
  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.nonModelPool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      throw error;
    } finally {
      client.release(broken);
    }
  }
  private async write(
    input: NonModelUsageEvent,
    now: string,
    recorded: boolean
  ): Promise<NonModelWriteResult> {
    const event = normalizeNonModelEvent(input);
    timestamp(now);
    const fingerprint = eventFingerprint(event);
    return this.transaction(async (client) => {
      // A small fixed admission lock bounds pending rows and serializes dual identity checks.
      // Hash collisions only serialize; neither alter a row nor grant a tenant identity.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(current_schema() || ':usage:nonmodel:admission',0))"
      );
      const found = await client.query<Row>(
        'SELECT * FROM usage_nonmodel_events WHERE tenant_id=$1 AND (id=$2 OR (service=$3 AND request_id=$4)) FOR UPDATE',
        [event.tenantId, event.id, event.service, event.requestId]
      );
      if (found.rows.length) {
        if (found.rows.length !== 1 || found.rows[0]!.fingerprint !== fingerprint)
          throw new NonModelUsageError('identity_conflict');
        const previous = found.rows[0]!;
        eventOf(previous);
        if (recorded && previous.recorded_at === null)
          await client.query(
            'UPDATE usage_nonmodel_events SET recorded_at=$3,lease_token=NULL WHERE tenant_id=$1 AND id=$2',
            [event.tenantId, event.id, now]
          );
        return {
          outcome: 'duplicate',
          state: recorded || previous.recorded_at !== null ? 'recorded' : 'pending'
        };
      }
      if (!recorded) {
        const pending = await client.query<{ n: string }>(
          'SELECT count(*)::text AS n FROM usage_nonmodel_events WHERE recorded_at IS NULL'
        );
        if (BigInt(pending.rows[0]!.n) >= 10000n) throw new NonModelUsageError('capacity_exceeded');
      }
      await client.query(
        'INSERT INTO usage_nonmodel_events (tenant_id,id,service,request_id,occurred_at,event,fingerprint,recorded_at,created_at,next_attempt_at) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$9)',
        [
          event.tenantId,
          event.id,
          event.service,
          event.requestId,
          event.occurredAt,
          JSON.stringify(event),
          fingerprint,
          recorded ? now : null,
          now
        ]
      );
      return { outcome: 'recorded', state: recorded ? 'recorded' : 'pending' };
    });
  }
  async recordNonModel(event: NonModelUsageEvent): Promise<NonModelWriteResult> {
    return this.write(event, new Date().toISOString(), true);
  }
  private filters(
    tenantId: string,
    query: NonModelUsageQuery
  ): { where: string; values: unknown[] } {
    const values: unknown[] = [tenantId];
    let where = 'tenant_id=$1 AND recorded_at IS NOT NULL';
    const append = (expression: string, value: unknown): void => {
      values.push(value);
      where += ` AND ${expression}=$${values.length}`;
    };
    if (query.from) {
      values.push(query.from);
      where += ` AND occurred_at >= $${values.length}`;
    }
    if (query.to) {
      values.push(query.to);
      where += ` AND occurred_at < $${values.length}`;
    }
    if (query.service) append('service', query.service);
    if (query.action) append("event->>'action'", query.action);
    if (query.subject) {
      append("event->'subject'->>'kind'", query.subject.kind);
      append("event->'subject'->>'id'", query.subject.id);
    }
    return { where, values };
  }
  async listNonModel(
    tenantId: string,
    input: NonModelUsagePageQuery = {}
  ): Promise<NonModelUsagePage> {
    const query = normalizeQuery(tenantId, input);
    const after = decodeCursor(tenantId, query);
    const filters = this.filters(tenantId, query);
    let where = filters.where;
    const values = filters.values;
    if (after) {
      values.push(after.time, after.id);
      where += ` AND (occurred_at,id COLLATE "C") > ($${values.length - 1}::timestamptz,$${values.length}::text COLLATE "C")`;
    }
    values.push(query.limit + 1);
    const result = await this.nonModelPool.query<Row>(
      `SELECT * FROM usage_nonmodel_events WHERE ${where} ORDER BY occurred_at,id COLLATE "C" LIMIT $${values.length}`,
      values
    );
    const events = result.rows.slice(0, query.limit).map((row): NonModelUsageRecord => ({
      ...eventOf(row),
      recordedAt: row.recorded_at!.toISOString()
    }));
    return {
      events,
      nextCursor:
        result.rows.length > query.limit ? encodeCursor(tenantId, query, events.at(-1)!) : null
    };
  }
  async totalsNonModel(
    tenantId: string,
    input: NonModelUsageQuery = {}
  ): Promise<NonModelUsageTotals> {
    const query = normalizeQuery(tenantId, input);
    const { where, values } = this.filters(tenantId, query);
    const result = await this.nonModelPool.query<{
      status: NonModelUsageEvent['status'];
      events: string;
      requests: string;
      received: string;
      sent: string;
      unknown: string;
    }>(
      `SELECT event->>'status' AS status,count(*)::text AS events,coalesce(sum((event->>'requestCount')::numeric),0)::text AS requests,coalesce(sum((event->>'receivedBytes')::numeric),0)::text AS received,coalesce(sum((event->>'sentBytes')::numeric),0)::text AS sent,count(*) FILTER (WHERE event->>'sentBytes' IS NULL)::text AS unknown FROM usage_nonmodel_events WHERE ${where} GROUP BY event->>'status'`,
      values
    );
    let events = 0n,
      requests = 0n,
      received = 0n,
      sent = 0n,
      unknown = 0n;
    const byStatus: NonModelUsageTotals['byStatus'] = {};
    for (const row of result.rows) {
      events += BigInt(row.events);
      requests += BigInt(row.requests);
      received += BigInt(row.received);
      sent += BigInt(row.sent);
      unknown += BigInt(row.unknown);
      byStatus[row.status] = row.events;
    }
    return {
      events: String(events),
      requestCount: String(requests),
      receivedBytes: String(received),
      knownSentBytes: String(sent),
      unknownSentBytesEvents: String(unknown),
      byStatus,
      billable: false
    };
  }
  nonModelOutbox(): NonModelUsageOutboxStore {
    const accept = (event: NonModelUsageEvent, now: string): Promise<NonModelWriteResult> =>
      this.write(event, now, false);
    return {
      accept,
      enqueue: async (event, now) => {
        await accept(event, now);
      },
      claimDue: async (limit, now, leaseMs) => {
        validateClaim(limit, now, leaseMs);
        const leaseToken = randomUUID();
        const result = await this.nonModelPool.query<Row>(
          `UPDATE usage_nonmodel_events e SET next_attempt_at=$1::timestamptz+($2 * interval '1 millisecond'),lease_token=$3 WHERE (e.tenant_id,e.id) IN (SELECT tenant_id,id FROM usage_nonmodel_events WHERE recorded_at IS NULL AND next_attempt_at <= $1::timestamptz ORDER BY next_attempt_at,tenant_id,id LIMIT $4 FOR UPDATE SKIP LOCKED) RETURNING e.*`,
          [now, leaseMs, leaseToken, limit]
        );
        return result.rows.map((row): UsageOutboxEntry<NonModelUsageEvent> => ({
          id: JSON.stringify([row.tenant_id, row.id]),
          event: eventOf(row),
          attempts: row.attempts,
          lastError: row.last_error,
          nextAttemptAt: row.next_attempt_at.toISOString(),
          createdAt: row.created_at.toISOString(),
          leaseToken: row.lease_token!
        }));
      },
      markDelivered: async (id, leaseToken) => {
        const [tenantId, eventId] = decodeIdentity(id);
        const result = await this.nonModelPool.query(
          'SELECT 1 FROM usage_nonmodel_events WHERE tenant_id=$1 AND id=$2 AND recorded_at IS NULL AND lease_token=$3',
          [tenantId, eventId, leaseToken ?? null]
        );
        if (result.rows.length) throw new NonModelUsageError('unavailable'); // receipt alone never fabricates ledger persistence
      },
      markFailed: async (id, attempts, error, next, leaseToken) => {
        const [tenantId, eventId] = decodeIdentity(id);
        timestamp(next);
        identifier(error);
        if (!Number.isInteger(attempts) || attempts < 1 || attempts > 1000000)
          throw new NonModelUsageError('invalid_event');
        await this.nonModelPool.query(
          'UPDATE usage_nonmodel_events SET attempts=$4,last_error=$5,next_attempt_at=$6,lease_token=NULL WHERE tenant_id=$1 AND id=$2 AND recorded_at IS NULL AND lease_token=$3 AND attempts=$4-1',
          [tenantId, eventId, leaseToken ?? null, attempts, error.slice(0, 64), next]
        );
      },
      pendingCount: async () => {
        const result = await this.nonModelPool.query<{ n: string }>(
          'SELECT count(*)::text AS n FROM usage_nonmodel_events WHERE recorded_at IS NULL'
        );
        return Number(result.rows[0]!.n);
      }
    };
  }
}
function decodeIdentity(id: string): [string, string] {
  try {
    const value: unknown = JSON.parse(id);
    if (!Array.isArray(value) || value.length !== 2) throw new Error();
    return [identifier(value[0]), identifier(value[1])];
  } catch {
    throw new NonModelUsageError('invalid_event');
  }
}
