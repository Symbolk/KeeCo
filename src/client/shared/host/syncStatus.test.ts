import { describe, expect, it } from 'vitest';
import { buildSyncStatusRequest, describeSyncStatus, parseSyncStatusView } from './syncStatus';

function statusView(overrides: {
  pendingIntents?: number;
  superseded?: number;
  tombstones?: number;
  rows?: number;
}) {
  const total = overrides.pendingIntents ?? 0;
  const rows = overrides.rows ?? total;
  return {
    tenantId: 'tenant-a',
    principal: { type: 'user', id: 'user-a' },
    authorizationGeneration: 'gen-1',
    conflictStrategies: {
      session: 'pending' as const,
      artifact: 'pending' as const,
      document: 'branch' as const,
      'model-config': 'pending' as const,
      memory: 'conflict' as const
    },
    checkpoints: [],
    queues: { pendingIntents: total, tombstones: overrides.tombstones ?? 0, limit: 200 },
    pendingIntents: Array.from({ length: rows }, (_value, index) => ({
      requestKey: `intent-${index}`,
      resourceKind: 'session' as const,
      resourceId: `session-${index}`,
      operation: 'upsert' as const,
      createdAt: '2026-10-18T00:00:00.000Z',
      authorizationGeneration: 'gen-1',
      superseded: index < (overrides.superseded ?? 0)
    })),
    tombstones: [],
    handoffs: [],
    offlineWindowMs: 30 * 24 * 60 * 60 * 1000,
    tombstoneTtlMs: 90 * 24 * 60 * 60 * 1000,
    generatedAt: '2026-10-18T00:00:01.000Z'
  };
}

describe('sync status view wiring', () => {
  it('declares the transport version and the caller principal explicitly', () => {
    const request = buildSyncStatusRequest({ tenantId: 'tenant-a', userId: 'user-a' });
    expect(request['protocolVersion']).toBe(1);
    expect(request['scope']).toEqual({
      tenantId: 'tenant-a',
      principal: { type: 'user', id: 'user-a' },
      resourceKind: 'session',
      resourceId: ''
    });
    expect(request['checkpoints']).toEqual([]);
  });

  it('reports a caught-up queue without inventing work', () => {
    const display = describeSyncStatus(parseSyncStatusView(statusView({ tombstones: 4 })));
    expect(display.summary.label).toBe('同步已跟上');
    expect(display.summary.tone).toBe('ready');
    expect(display.summary.detail).toContain('墓碑 4 条');
    expect(display.pending).toEqual([]);
  });

  it('keeps superseded intents visible and explains the replay', () => {
    const display = describeSyncStatus(
      parseSyncStatusView(statusView({ pendingIntents: 3, superseded: 1 }))
    );
    expect(display.summary.tone).toBe('warning');
    expect(display.summary.label).toContain('3 项待提交');
    expect(display.summary.label).toContain('1 项旧授权');
    expect(display.summary.detail).toContain('按新授权重放');
    expect(display.pendingTotal).toBe(3);
    expect(display.superseded).toBe(1);
  });

  it('says so when the server total exceeds the rendered rows', () => {
    const display = describeSyncStatus(
      parseSyncStatusView(statusView({ pendingIntents: 9, rows: 2 }))
    );
    expect(display.pending).toHaveLength(2);
    expect(display.summary.detail).toContain('仅显示前 2 项');
  });

  it('never claims "the first 0 items" when only the queue count is known', () => {
    // The viewer reports the tenant-wide count but sends rows only for named
    // checkpoints; with no checkpoints the rows are legitimately empty.
    const display = describeSyncStatus(
      parseSyncStatusView(statusView({ pendingIntents: 5, rows: 0 }))
    );
    expect(display.pendingTotal).toBe(5);
    expect(display.pending).toEqual([]);
    expect(display.summary.label).toContain('5 项待提交');
    expect(display.summary.detail).not.toContain('仅显示前');
    expect(display.summary.detail).toContain('逐项明细按会话查询');
    expect(display.superseded).toBe(0);
  });

  it('maps intents to the queued wording used by the sync view', () => {
    const display = describeSyncStatus(parseSyncStatusView(statusView({ pendingIntents: 1 })));
    expect(display.detailLines).toHaveLength(1);
    expect(display.detailLines[0]?.label).toContain('待上传');
    expect(display.detailLines[0]?.tone).toBe('pending');
  });

  it('rejects a drifted payload instead of rendering guessed numbers', () => {
    expect(() =>
      parseSyncStatusView({ ...statusView({ pendingIntents: 1 }), extra: true })
    ).toThrow('sync_status_view_invalid');
    expect(() => parseSyncStatusView({ queues: { pendingIntents: 1 } })).toThrow(
      'sync_status_view_invalid'
    );
  });
});
