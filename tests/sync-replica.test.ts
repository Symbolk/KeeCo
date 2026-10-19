import { describe, expect, it } from 'vitest';
import { SyncReplica, SyncReplicaError, type SyncReplicaBatch } from '@keeco/plugins/edge';

/**
 * Sync replica walker (EC-05b client half, protocol §5.1 page+ack) —
 * WRITTEN, NOT RUN — executed in the unified verification phase (A05).
 * Pure logic against a scripted transport: no HTTP, no timers, no storage;
 * every scripted response body is shaped to pass the frozen contracts DTOs.
 */

const scope = {
  tenantId: 't-1',
  principal: { type: 'user' as const, id: 'u-1' },
  resourceKind: 'session' as const,
  resourceId: ''
};

const highWater = { value: 'w-1', committedAt: '2026-10-17T00:00:00.000Z', ordinal: 1 };

interface Call {
  readonly path: string;
  readonly body: unknown;
}

const harness = (handlers: ((path: string, body: unknown) => unknown)[]) => {
  const calls: Call[] = [];
  const batches: SyncReplicaBatch[] = [];
  let next = 0;
  const replica = new SyncReplica({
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
    checkpointId: 'ckpt-1',
    apply: async (batch) => {
      batches.push(batch);
    }
  });
  return { calls, batches, replica };
};

const statusNoCursor = () => ({
  scope,
  checkpointId: 'ckpt-1',
  hasCursor: false,
  cursor: null,
  authorizationGeneration: '1',
  pendingIntents: 0,
  tombstones: 0
});

const statusWithCursor = (cursor: string) => ({
  scope,
  checkpointId: 'ckpt-1',
  hasCursor: true,
  cursor,
  authorizationGeneration: '1',
  pendingIntents: 0,
  tombstones: 0
});

const snapshotPage = (
  over: Partial<{ nextCursor: string | null; complete: boolean; items: unknown[] }>
) => ({
  snapshotId: 'snap-1',
  items: over.items ?? [],
  position: 'p-1',
  highWater,
  nextCursor: over.nextCursor ?? null,
  complete: over.complete ?? false
});

const incrementalPage = (over: {
  fromCursor: string;
  nextCursor: string | null;
  hasMore: boolean;
  changes?: Array<{ resourceId: string; version: string }>;
}) => ({
  fromCursor: over.fromCursor,
  changes: (over.changes ?? []).map((change) => ({
    kind: 'upsert' as const,
    resourceId: change.resourceId,
    version: change.version,
    digest: null,
    item: { id: change.resourceId }
  })),
  nextCursor: over.nextCursor,
  hasMore: over.hasMore,
  highWater
});

describe('SyncReplica', () => {
  it('walks a multi-page baseline: applies every page before committing the final cursor', async () => {
    const { calls, batches, replica } = harness([
      (_p, _b) => statusNoCursor(),
      (_p, body) => {
        expect((body as { cursor: string | null }).cursor).toBeNull();
        return snapshotPage({
          items: [{ id: 'a' }, { id: 'b' }],
          nextCursor: 'chain-1',
          complete: false
        });
      },
      (_p, body) => {
        // The chained page request carries the previous nextCursor.
        expect((body as { cursor: string | null }).cursor).toBe('chain-1');
        return snapshotPage({
          items: [{ id: 'c' }],
          nextCursor: 'baseline-cursor',
          complete: true
        });
      },
      (_p, body) => {
        expect(body).toEqual({
          protocolVersion: 1,
          scope,
          checkpointId: 'ckpt-1',
          cursor: 'baseline-cursor'
        });
        return { result: 'committed' };
      }
    ]);
    const report = await replica.pull();
    expect(report.mode).toBe('baseline');
    expect(report.pages).toBe(2);
    expect(report.appliedItems).toBe(3);
    expect(report.committedCursor).toBe('baseline-cursor');
    expect(report.hasMore).toBe(false);
    // Apply strictly precedes the baseline commit.
    expect(batches.map((batch) => batch.kind)).toEqual(['snapshot', 'snapshot']);
    expect(calls[3]?.path).toBe('/api/v1/sync/snapshot/commit-baseline');
  });

  it('runs incremental page+ack with the read fromCursor as the CAS expectation', async () => {
    const { batches, replica } = harness([
      (_p, _b) => statusWithCursor('c-0'),
      () =>
        incrementalPage({
          fromCursor: 'c-0',
          nextCursor: 'c-1',
          hasMore: true,
          changes: [{ resourceId: 'r-1', version: 'v-1' }]
        }),
      (_p, body) => {
        expect(body).toEqual({
          protocolVersion: 1,
          scope,
          checkpointId: 'ckpt-1',
          expected: 'c-0',
          next: 'c-1'
        });
        return { result: 'committed' };
      },
      () =>
        incrementalPage({
          fromCursor: 'c-1',
          nextCursor: 'c-2',
          hasMore: false,
          changes: [{ resourceId: 'r-2', version: 'v-2' }]
        }),
      (_p, body) => {
        expect(body).toEqual({
          protocolVersion: 1,
          scope,
          checkpointId: 'ckpt-1',
          expected: 'c-1',
          next: 'c-2'
        });
        return { result: 'committed' };
      }
    ]);
    const report = await replica.pull();
    expect(report.mode).toBe('incremental');
    expect(report.appliedChanges).toBe(2);
    expect(report.committedCursor).toBe('c-2');
    expect(report.hasMore).toBe(false);
    expect(batches).toHaveLength(2);
    expect((batches[0] as { fromCursor: string }).fromCursor).toBe('c-0');
  });

  it('re-reads after a stale CAS and reports the stored cursor it converged on', async () => {
    const { replica } = harness([
      (_p, _b) => statusWithCursor('c-0'),
      () =>
        incrementalPage({
          fromCursor: 'c-0',
          nextCursor: 'c-1',
          hasMore: true,
          changes: [{ resourceId: 'r-1', version: 'v-1' }]
        }),
      () => ({ result: 'stale' }), // a concurrent committer moved the stored cursor
      () => incrementalPage({ fromCursor: 'c-2', nextCursor: null, hasMore: false, changes: [] })
    ]);
    const report = await replica.pull();
    // The duplicate apply was legal; the loop re-read the winner's cursor.
    expect(report.appliedChanges).toBe(1);
    expect(report.committedCursor).toBe('c-2');
    expect(report.hasMore).toBe(false);
  });

  it('skips the ack entirely for an empty page', async () => {
    const { calls, replica } = harness([
      (_p, _b) => statusWithCursor('c-9'),
      () => incrementalPage({ fromCursor: 'c-9', nextCursor: null, hasMore: false, changes: [] })
    ]);
    const report = await replica.pull();
    expect(report.appliedChanges).toBe(0);
    expect(report.pages).toBe(1);
    expect(calls.some((call) => call.path === '/api/v1/sync/incremental/commit')).toBe(false);
  });

  it('surfaces a delivered-changes page without an advance cursor as missing_advance', async () => {
    const { replica } = harness([
      (_p, _b) => statusWithCursor('c-0'),
      () =>
        incrementalPage({
          fromCursor: 'c-0',
          nextCursor: null,
          hasMore: false,
          changes: [{ resourceId: 'r-1', version: 'v-1' }]
        })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({ code: 'missing_advance' });
  });

  it('maps a server error envelope to server_refused with the server code (sync_gap restarts via re-pull)', async () => {
    const { replica } = harness([
      (_p, _b) => statusNoCursor(),
      () => snapshotPage({ items: [{ id: 'a' }], nextCursor: 'chain-1', complete: false }),
      () => ({
        error: { code: 'sync_gap', message: 'Snapshot baseline moved; restart the snapshot' }
      })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({
      code: 'server_refused',
      serverCode: 'sync_gap'
    });
  });

  it('wraps transport failures as transport_failed', async () => {
    const { replica } = harness([
      (_p, _b) => statusNoCursor(),
      () => {
        throw new Error('network down');
      }
    ]);
    const error: NodeJS.ErrnoException | SyncReplicaError = await replica.pull().then(
      () => {
        throw new Error('expected a rejection');
      },
      (failure: NodeJS.ErrnoException | SyncReplicaError) => failure
    );
    expect(error).toBeInstanceOf(SyncReplicaError);
    expect((error as SyncReplicaError).code).toBe('transport_failed');
  });

  it('rejects schema-invalid page responses as invalid_response', async () => {
    const { replica } = harness([
      (_p, _b) => statusNoCursor(),
      // Missing highWater: the strict DTO must refuse this body.
      () => ({ snapshotId: 'snap-1', items: [], position: 'p', nextCursor: 'x', complete: true })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('raises baseline_overtaken when a concurrent committer wins the baseline CAS', async () => {
    const { replica } = harness([
      (_p, _b) => statusNoCursor(),
      () => snapshotPage({ items: [{ id: 'a' }], nextCursor: 'baseline-cursor', complete: true }),
      () => ({ result: 'stale' })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({ code: 'baseline_overtaken' });
  });

  it('enforces the page budget on a runaway snapshot chain', async () => {
    let pagesServed = 0;
    const calls: Call[] = [];
    const walker = new SyncReplica({
      transport: {
        post: async (path, body) => {
          calls.push({ path, body });
          if (path === '/api/v1/sync/status') return statusNoCursor();
          pagesServed += 1;
          return snapshotPage({
            items: [{ id: `a-${pagesServed}` }],
            nextCursor: `chain-${pagesServed}`,
            complete: false
          });
        }
      },
      scope,
      checkpointId: 'ckpt-1',
      apply: async () => undefined,
      maxPages: 2
    });
    await expect(walker.pull()).rejects.toMatchObject({ code: 'page_budget' });
    expect(pagesServed).toBe(2);
    expect(calls).toHaveLength(3); // status + two pages, never a third
  });

  it('stops an endless incremental stream at the budget and reports hasMore', async () => {
    let reads = 0;
    const walker = new SyncReplica({
      transport: {
        post: async (path) => {
          if (path === '/api/v1/sync/status') return statusWithCursor('c-0');
          if (path === '/api/v1/sync/incremental/commit') return { result: 'committed' };
          reads += 1;
          return incrementalPage({
            fromCursor: `c-${reads - 1}`,
            nextCursor: `c-${reads}`,
            hasMore: true,
            changes: [{ resourceId: `r-${reads}`, version: 'v-1' }]
          });
        }
      },
      scope,
      checkpointId: 'ckpt-1',
      apply: async () => undefined,
      maxPages: 2
    });
    const report = await walker.pull();
    expect(report.pages).toBe(2);
    expect(report.hasMore).toBe(true); // the host pulls again
    expect(report.committedCursor).toBe('c-2');
    expect(reads).toBe(2);
  });

  it('validates every snapshot page against the strict DTO (extra member refused)', async () => {
    const { replica } = harness([
      (_p, _b) => statusNoCursor(),
      () => ({
        ...snapshotPage({ items: [], nextCursor: 'baseline-cursor', complete: true }),
        extra: 1
      })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('rebuilds from a snapshot when the server expires the checkpoint (S06 wire half)', async () => {
    // status says a cursor exists, but the incremental page answers the S06
    // typed refusal (older than tombstone retention — deletions were swept,
    // incremental repair would silently miss them). The replica must fall
    // back to a full baseline walk, not surface the refusal.
    const { replica, calls, batches } = harness([
      (_p, _b) => statusWithCursor('stale-cursor'),
      () => ({ error: { code: 'sync_cursor_expired', message: 'rebuild from a snapshot' } }),
      () => snapshotPage({ items: [{ id: 'r-1' }], nextCursor: 'chain-1', complete: false }),
      () => snapshotPage({ items: [], nextCursor: 'fresh-baseline', complete: true }),
      () => ({ result: 'committed' })
    ]);
    const report = await replica.pull();
    expect(report.mode).toBe('baseline'); // this cycle rebuilt
    expect(report.committedCursor).toBe('fresh-baseline');
    expect(calls.map((call) => call.path)).toEqual([
      '/api/v1/sync/status',
      '/api/v1/sync/incremental/page',
      '/api/v1/sync/snapshot/page',
      '/api/v1/sync/snapshot/page',
      '/api/v1/sync/snapshot/commit-baseline'
    ]);
    expect(batches[0]?.kind).toBe('snapshot');
  });

  it('rebuilds the same way when the baseline row is gone (sync_cursor_unknown)', async () => {
    const { replica, calls } = harness([
      (_p, _b) => statusWithCursor('phantom-cursor'),
      () => ({
        error: { code: 'sync_cursor_unknown', message: 'No baseline; run a snapshot first' }
      }),
      () => snapshotPage({ items: [], nextCursor: 'baseline-cursor', complete: true }),
      () => ({ result: 'committed' })
    ]);
    const report = await replica.pull();
    expect(report.mode).toBe('baseline');
    expect(report.committedCursor).toBe('baseline-cursor');
    expect(calls.some((call) => call.path === '/api/v1/sync/snapshot/commit-baseline')).toBe(true);
  });

  it('keeps any other typed refusal a refusal (only the two rebuild codes fall back)', async () => {
    const { replica } = harness([
      (_p, _b) => statusWithCursor('c-0'),
      () => ({ error: { code: 'sync_authorization_stale', message: 'generation moved' } })
    ]);
    await expect(replica.pull()).rejects.toMatchObject({
      code: 'server_refused',
      serverCode: 'sync_authorization_stale'
    });
  });
});
