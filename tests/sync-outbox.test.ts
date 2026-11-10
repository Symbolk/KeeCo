import { describe, expect, it } from 'vitest';
import {
  InMemorySyncOutboxStore,
  SyncOutbox,
  SyncOutboxError,
  type SyncOutboxEntry
} from '@keeco/plugins/edge';

/**
 * Sync outbox (EC-05b client write half, protocol §5.1 intents) —
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 * Scripted transport + in-memory store: no HTTP, no timers, no storage.
 */

const scope = {
  tenantId: 't-1',
  principal: { type: 'user' as const, id: 'u-1' },
  resourceKind: 'session' as const,
  resourceId: ''
};

const entry = (requestKey: string, over: Partial<SyncOutboxEntry> = {}): SyncOutboxEntry => ({
  requestKey,
  resourceId: over.resourceId ?? `res-${requestKey}`,
  operation: over.operation ?? 'upsert',
  payload: over.payload ?? { key: requestKey },
  createdAt: over.createdAt ?? '2026-10-17T00:00:00.000Z'
});

const enqueueOk = (outcome: 'queued' | 'replayed', requestKey: string) => ({
  outcome,
  intent: {
    requestKey,
    digest: `digest-${requestKey}`,
    resourceKind: 'session',
    resourceId: `res-${requestKey}`,
    operation: 'upsert',
    payload: {},
    createdAt: '2026-10-17T00:00:00.000Z'
  }
});

const reconnect = (decision: 'open' | 'settled' | 'stale' | 'missing', requestKey: string) => ({
  intent:
    decision === 'missing'
      ? null
      : {
          requestKey,
          digest: `digest-${requestKey}`,
          resourceKind: 'session',
          resourceId: `res-${requestKey}`,
          operation: 'upsert',
          payload: {},
          createdAt: '2026-10-17T00:00:00.000Z',
          ...(decision === 'settled'
            ? { settled: { status: 'applied', settledAt: '2026-10-17T01:00:00.000Z' } }
            : {})
        },
  decision
});

const harness = (handlers: ((path: string, body: unknown) => unknown)[]) => {
  const calls: Array<{ path: string; body: unknown }> = [];
  let next = 0;
  const store = new InMemorySyncOutboxStore();
  const outbox = new SyncOutbox({
    transport: {
      post: async (path, body) => {
        calls.push({ path, body });
        const handler = handlers[next];
        next += 1;
        if (!handler) throw new Error(`unexpected transport call #${next}`);
        return handler(path, body);
      }
    },
    scope,
    store
  });
  return { calls, outbox, store };
};

describe('SyncOutbox', () => {
  it('delivers pending entries in append order with the frozen request body', async () => {
    const { calls, outbox, store } = harness([
      () => enqueueOk('queued', 'k-1'),
      () => enqueueOk('queued', 'k-2')
    ]);
    await outbox.append(entry('k-1'));
    await outbox.append(entry('k-2'));
    const report = await outbox.flush();
    expect(report).toMatchObject({ attempted: 2, delivered: 2, remaining: 0 });
    expect(report.conflicts).toHaveLength(0);
    expect(calls.map((call) => (call.body as { requestKey: string }).requestKey)).toEqual([
      'k-1',
      'k-2'
    ]);
    // H09 envelope (E-VER): the client declares its protocol version on every
    // sync request; absent would mean v1 by contract, but the outbox states
    // it explicitly so a mixed-version server answers precisely.
    expect(calls[0]?.body).toEqual({
      protocolVersion: 1,
      scope,
      requestKey: 'k-1',
      resourceId: 'res-k-1',
      operation: 'upsert',
      payload: { key: 'k-1' }
    });
    expect((await store.listPending()).length).toBe(0);
  });

  it('stops the walk at the first transport failure and resumes without duplicates', async () => {
    const { calls, outbox, store } = harness([
      () => enqueueOk('queued', 'k-1'),
      () => {
        throw new Error('network down');
      }, // k-2 fails; k-3 must not be attempted
      () => enqueueOk('replayed', 'k-2'), // resume: same key answers replayed
      () => enqueueOk('queued', 'k-3')
    ]);
    await outbox.append(entry('k-1'));
    await outbox.append(entry('k-2'));
    await outbox.append(entry('k-3'));
    const first = await outbox.flush();
    expect(first).toMatchObject({ attempted: 2, delivered: 1, remaining: 2 });
    expect((await store.listPending()).map((pending) => pending.requestKey)).toEqual([
      'k-2',
      'k-3'
    ]);

    const second = await outbox.flush();
    expect(second).toMatchObject({ attempted: 2, delivered: 2, remaining: 0 });
    // Order discipline held: k-2 was retried before k-3, same requestKey.
    expect(calls.map((call) => (call.body as { requestKey: string }).requestKey)).toEqual([
      'k-1',
      'k-2',
      'k-2',
      'k-3'
    ]);
  });

  it('treats conflict as a durable answer: surfaced, removed, never retried', async () => {
    // The harness pops ONE scripted handler per transport call (in call
    // order): a conflict for k-1 must not consume the only handler and turn
    // the k-2 delivery into an "unexpected transport call" failure.
    const { outbox, store } = harness([
      () => ({ outcome: 'conflict', intent: enqueueOk('queued', 'k-1').intent }),
      () => enqueueOk('queued', 'k-2')
    ]);
    await outbox.append(entry('k-1'));
    await outbox.append(entry('k-2'));
    const report = await outbox.flush();
    expect(report.delivered).toBe(1);
    expect(report.conflicts).toEqual([{ requestKey: 'k-1', resourceId: 'res-k-1' }]);
    expect(report.remaining).toBe(0);
    expect((await store.listPending()).map((pending) => pending.requestKey)).toEqual([]);
  });

  it('stops on a server error envelope and keeps the entries pending', async () => {
    const { outbox, store } = harness([
      () => ({ error: { code: 'sync_scope_mismatch', message: 'refused' } })
    ]);
    await outbox.append(entry('k-1'));
    await outbox.append(entry('k-2'));
    const report = await outbox.flush();
    expect(report).toMatchObject({ attempted: 1, delivered: 0, remaining: 2 });
    expect((await store.listPending()).length).toBe(2);
  });

  it('rejects schema-invalid enqueue responses', async () => {
    const { outbox } = harness([
      // outcome outside the enum fails the strict DTO.
      () => ({ outcome: 'maybe', intent: enqueueOk('queued', 'k-1').intent })
    ]);
    await outbox.append(entry('k-1'));
    await expect(outbox.flush()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('recovers a settled key: decision returned, entry cleared', async () => {
    const { outbox, store } = harness([() => reconnect('settled', 'k-1')]);
    await outbox.append(entry('k-1'));
    const recovery = await outbox.recover('k-1');
    expect(recovery.decision).toBe('settled');
    expect(recovery.intent?.settled?.status).toBe('applied');
    expect((await store.listPending()).length).toBe(0);
  });

  it('keeps the entry pending when the server answers open/stale/missing', async () => {
    for (const decision of ['open', 'stale', 'missing'] as const) {
      const { outbox, store } = harness([() => reconnect(decision, 'k-1')]);
      await outbox.append(entry('k-1'));
      const recovery = await outbox.recover('k-1');
      expect(recovery.decision).toBe(decision);
      expect((await store.listPending()).length).toBe(1);
    }
  });

  it('refuses an empty requestKey and deduplicates appends', async () => {
    const { outbox, store } = harness([]);
    const refusal: unknown = await outbox.append(entry('')).then(
      () => {
        throw new Error('expected a rejection');
      },
      (failure: unknown) => failure
    );
    expect(refusal).toBeInstanceOf(SyncOutboxError);
    expect((refusal as SyncOutboxError).code).toBe('invalid_entry');
    await outbox.append(entry('k-1'));
    await outbox.append(entry('k-1', { payload: { later: true } })); // idempotent: first wins
    const pending = await store.listPending();
    expect(pending).toHaveLength(1);
    expect((pending[0] as { payload: unknown }).payload).toEqual({ key: 'k-1' });
  });

  it('cancels a pending entry on host command', async () => {
    const { outbox, store } = harness([]);
    await outbox.append(entry('k-1'));
    await outbox.cancel('k-1');
    expect((await store.listPending()).length).toBe(0);
  });
});
