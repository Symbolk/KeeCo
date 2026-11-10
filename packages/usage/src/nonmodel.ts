import { createHash } from 'node:crypto';
import type { UsageStatus } from './types.js';
import type { UsageOutboxStore } from './outbox.js';

export interface NonModelUsageEvent {
  readonly kind: 'nonmodel';
  readonly id: string;
  readonly tenantId: string;
  readonly requestId: string;
  /** Authenticated by the calling domain, never inferred from a userId fallback. */
  readonly subject: { readonly kind: 'user' | 'service'; readonly id: string };
  readonly service: string;
  readonly action: string;
  readonly status: UsageStatus;
  readonly errorCode: string | null;
  readonly requestCount: number;
  readonly receivedBytes: number;
  /** null means this measurement was not collected; zero means measured zero. */
  readonly sentBytes: number | null;
  readonly occurredAt: string;
}
export interface NonModelUsageRecord extends NonModelUsageEvent {
  readonly recordedAt: string;
}
export interface NonModelUsageQuery {
  readonly from?: string;
  readonly to?: string;
  readonly service?: string;
  readonly action?: string;
  readonly subject?: NonModelUsageEvent['subject'];
}
export interface NonModelUsagePageQuery extends NonModelUsageQuery {
  readonly limit?: number;
  readonly cursor?: string;
}
export interface NonModelUsagePage {
  readonly events: NonModelUsageRecord[];
  readonly nextCursor: string | null;
}
export interface NonModelUsageTotals {
  readonly events: string;
  readonly requestCount: string;
  readonly receivedBytes: string;
  readonly knownSentBytes: string;
  readonly unknownSentBytesEvents: string;
  readonly byStatus: Partial<Record<UsageStatus, string>>;
  /** No pricing policy exists for these facts. Never mixed into model cost totals. */
  readonly billable: false;
}
export interface NonModelWriteResult {
  outcome: 'recorded' | 'duplicate';
  state: 'recorded' | 'pending';
}
export interface NonModelUsageStore {
  recordNonModel(event: NonModelUsageEvent): Promise<NonModelWriteResult>;
  listNonModel(tenantId: string, query?: NonModelUsagePageQuery): Promise<NonModelUsagePage>;
  totalsNonModel(tenantId: string, query?: NonModelUsageQuery): Promise<NonModelUsageTotals>;
}
export interface NonModelUsageOutboxStore extends UsageOutboxStore<NonModelUsageEvent> {
  accept(event: NonModelUsageEvent, now: string): Promise<NonModelWriteResult>;
}
export class NonModelUsageError extends Error {
  constructor(
    readonly code: 'invalid_event' | 'identity_conflict' | 'capacity_exceeded' | 'unavailable'
  ) {
    super(code);
    this.name = 'NonModelUsageError';
  }
}
function object(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw new NonModelUsageError('invalid_event');
  return value as Record<string, unknown>;
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 256 || value.trim() !== value)
    throw new NonModelUsageError('invalid_event');
  for (const char of value) {
    const point = char.codePointAt(0)!;
    if (point <= 0x1f || point === 0x7f || (point >= 0xd800 && point <= 0xdfff))
      throw new NonModelUsageError('invalid_event');
  }
  return value;
}
function token(value: unknown): string {
  const text = identifier(value);
  if (!/^[a-z][a-z0-9_.:-]{0,63}$/.test(text)) throw new NonModelUsageError('invalid_event');
  return text;
}
export function timestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new NonModelUsageError('invalid_event');
  return value;
}
function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new NonModelUsageError('invalid_event');
  return value;
}
const statuses: readonly UsageStatus[] = [
  'succeeded',
  'failed',
  'cancelled',
  'truncated',
  'refused'
];
export function normalizeNonModelEvent(input: unknown): NonModelUsageEvent {
  const value = object(input, [
    'kind',
    'id',
    'tenantId',
    'requestId',
    'subject',
    'service',
    'action',
    'status',
    'errorCode',
    'requestCount',
    'receivedBytes',
    'sentBytes',
    'occurredAt'
  ]);
  const subject = object(value['subject'], ['kind', 'id']);
  if (
    value['kind'] !== 'nonmodel' ||
    !['user', 'service'].includes(String(subject['kind'])) ||
    !statuses.includes(value['status'] as UsageStatus)
  )
    throw new NonModelUsageError('invalid_event');
  return {
    kind: 'nonmodel',
    id: identifier(value['id']),
    tenantId: identifier(value['tenantId']),
    requestId: identifier(value['requestId']),
    subject: { kind: subject['kind'] as 'user' | 'service', id: identifier(subject['id']) },
    service: token(value['service']),
    action: token(value['action']),
    status: value['status'] as UsageStatus,
    errorCode: value['errorCode'] === null ? null : token(value['errorCode']),
    requestCount: count(value['requestCount']),
    receivedBytes: count(value['receivedBytes']),
    sentBytes: value['sentBytes'] === null ? null : count(value['sentBytes']),
    occurredAt: timestamp(value['occurredAt'])
  };
}
export function eventFingerprint(event: NonModelUsageEvent): string {
  return createHash('sha256')
    .update(JSON.stringify(normalizeNonModelEvent(event)))
    .digest('hex');
}
export function normalizeQuery(
  tenantId: string,
  input: NonModelUsagePageQuery = {}
): Required<Pick<NonModelUsagePageQuery, 'limit'>> & NonModelUsagePageQuery {
  identifier(tenantId);
  const value = object(input, ['from', 'to', 'service', 'action', 'subject', 'limit', 'cursor']);
  const result: NonModelUsagePageQuery & { limit: number } = {
    limit: value['limit'] === undefined ? 100 : count(value['limit'])
  };
  if (result.limit < 1 || result.limit > 1000) throw new NonModelUsageError('invalid_event');
  if (value['from'] !== undefined) Object.assign(result, { from: timestamp(value['from']) });
  if (value['to'] !== undefined) Object.assign(result, { to: timestamp(value['to']) });
  if (result.from && result.to && result.from >= result.to)
    throw new NonModelUsageError('invalid_event');
  if (value['service'] !== undefined) Object.assign(result, { service: token(value['service']) });
  if (value['action'] !== undefined) Object.assign(result, { action: token(value['action']) });
  if (value['subject'] !== undefined) {
    const subject = object(value['subject'], ['kind', 'id']);
    if (!['user', 'service'].includes(String(subject['kind'])))
      throw new NonModelUsageError('invalid_event');
    Object.assign(result, { subject: { kind: subject['kind'], id: identifier(subject['id']) } });
  }
  if (value['cursor'] !== undefined) {
    if (typeof value['cursor'] !== 'string' || value['cursor'].length > 2048)
      throw new NonModelUsageError('invalid_event');
    Object.assign(result, { cursor: value['cursor'] });
    decodeCursor(tenantId, result);
  }
  return result;
}
function queryIdentity(tenantId: string, query: NonModelUsagePageQuery): string {
  return JSON.stringify([
    tenantId,
    query.from ?? null,
    query.to ?? null,
    query.service ?? null,
    query.action ?? null,
    query.subject ?? null
  ]);
}
export function encodeCursor(
  tenantId: string,
  query: NonModelUsagePageQuery,
  event: NonModelUsageRecord
): string {
  return Buffer.from(
    JSON.stringify({ query: queryIdentity(tenantId, query), time: event.occurredAt, id: event.id })
  ).toString('base64url');
}
export function decodeCursor(
  tenantId: string,
  query: NonModelUsagePageQuery
): { time: string; id: string } | null {
  if (query.cursor === undefined) return null;
  try {
    const value = object(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')), [
      'query',
      'time',
      'id'
    ]);
    if (value['query'] !== queryIdentity(tenantId, query)) throw new Error();
    return { time: timestamp(value['time']), id: identifier(value['id']) };
  } catch {
    throw new NonModelUsageError('invalid_event');
  }
}
export function matchesQuery(event: NonModelUsageEvent, query: NonModelUsageQuery): boolean {
  return (
    (!query.from || event.occurredAt >= query.from) &&
    (!query.to || event.occurredAt < query.to) &&
    (!query.service || event.service === query.service) &&
    (!query.action || event.action === query.action) &&
    (!query.subject ||
      (event.subject.kind === query.subject.kind && event.subject.id === query.subject.id))
  );
}
export function summarizeNonModel(events: Iterable<NonModelUsageEvent>): NonModelUsageTotals {
  let total = 0n,
    requests = 0n,
    received = 0n,
    sent = 0n,
    unknown = 0n;
  const counts: Partial<Record<UsageStatus, bigint>> = {};
  for (const event of events) {
    total += 1n;
    requests += BigInt(event.requestCount);
    received += BigInt(event.receivedBytes);
    if (event.sentBytes === null) unknown += 1n;
    else sent += BigInt(event.sentBytes);
    counts[event.status] = (counts[event.status] ?? 0n) + 1n;
  }
  return {
    events: String(total),
    requestCount: String(requests),
    receivedBytes: String(received),
    knownSentBytes: String(sent),
    unknownSentBytesEvents: String(unknown),
    byStatus: Object.fromEntries(
      Object.entries(counts).map(([status, value]) => [status, String(value)])
    ),
    billable: false
  };
}
/** Ledger-first with the SAME authority's typed outbox as a durable acceptance boundary. */
export class NonModelUsageMeter {
  constructor(
    private readonly store: NonModelUsageStore,
    private readonly outbox: NonModelUsageOutboxStore | null = null,
    private readonly now: () => Date = () => new Date()
  ) {}
  async record(input: NonModelUsageEvent): Promise<NonModelWriteResult> {
    const event = normalizeNonModelEvent(input);
    try {
      return await this.store.recordNonModel(event);
    } catch (error) {
      if (error instanceof NonModelUsageError && error.code !== 'unavailable') throw error;
      if (!this.outbox) throw new NonModelUsageError('unavailable');
      try {
        return await this.outbox.accept(event, this.now().toISOString());
      } catch (failure) {
        if (failure instanceof NonModelUsageError) throw failure;
        throw new NonModelUsageError('unavailable');
      }
    }
  }
}
