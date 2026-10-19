import { describe, expect, it } from 'vitest';

import {
  authorityHandoffSummary,
  pendingWriteSummary,
  resourceAvailabilitySummary
} from './syncView';

describe('pending write summary', () => {
  it('keeps queued edits pending until the queue drains', () => {
    const summary = pendingWriteSummary({
      resourceLabel: '项目计划.doc',
      state: 'queued',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ label: '待上传 · 项目计划.doc', tone: 'pending' });
    expect(summary.detail).toMatch(/按授权与冲突规则提交/u);
  });

  it('shows a conflict without claiming the local copy was overwritten', () => {
    const summary = pendingWriteSummary({
      resourceLabel: '会议纪要.md',
      state: 'conflict',
      updatedAt: '2026-10-17T10:00:00.000Z',
      conflictCount: 2
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.label).toContain('冲突待处理');
    expect(summary.detail).toContain('2 处冲突');
    expect(summary.detail).toMatch(/未被覆盖/u);
  });

  it('keeps a rejected edit local and says so', () => {
    const summary = pendingWriteSummary({
      resourceLabel: '预算表.xlsx',
      state: 'rejected',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/本地修改保留/u);
    expect(summary.detail).toMatch(/未写入远端/u);
  });

  it('marks a moved authority as read-only locally', () => {
    const summary = pendingWriteSummary({
      resourceLabel: '设计稿.sketch',
      state: 'authority-moved',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/只读/u);
  });
});

describe('authority handoff summary', () => {
  it('reports progress without optimistically claiming completion', () => {
    const summary = authorityHandoffSummary({
      resourceLabel: '项目资料',
      from: 'desktop',
      to: 'cloud',
      state: 'in-progress',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ label: '移交中：桌面 → 云端', tone: 'pending' });
    expect(summary.label).not.toContain('已移交');
  });

  it('confirms a completed single-resource handoff', () => {
    const summary = authorityHandoffSummary({
      resourceLabel: '项目资料',
      from: 'desktop',
      to: 'cloud',
      state: 'complete',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ label: '已移交：桌面 → 云端', tone: 'ready' });
  });

  it('keeps a failed handoff recoverable and never uses the device clock as authority', () => {
    const summary = authorityHandoffSummary({
      resourceLabel: '项目资料',
      from: 'desktop',
      to: 'mobile',
      state: 'failed',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.label).toContain('可恢复');
    expect(summary.detail).toMatch(/未用设备时间覆盖/u);
  });
});

describe('resource availability summary', () => {
  it('shows a deletion marker rather than "gone and free to recreate"', () => {
    const summary = resourceAvailabilitySummary({
      resourceLabel: '旧版预算表.xlsx',
      state: 'tombstoned',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'offline' });
    expect(summary.label).toContain('已删除');
    expect(summary.detail).toMatch(/不会复活/u);
  });

  it('requires an approved full rebuild for an expired cursor', () => {
    const summary = resourceAvailabilitySummary({
      resourceLabel: '会议纪要',
      state: 'cursor-expired',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/全量重建/u);
    expect(summary.detail).toMatch(/不能用过期游标/u);
  });

  it('does not promise immediate recall after a revocation', () => {
    const summary = resourceAvailabilitySummary({
      resourceLabel: '共享资料库',
      state: 'revoked',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'offline' });
    expect(summary.detail).toMatch(/不承诺立即收回/u);
  });

  it('treats a restored backup as needing re-confirmation, not as authority', () => {
    const summary = resourceAvailabilitySummary({
      resourceLabel: '客户档案',
      state: 'restored-backup',
      updatedAt: '2026-10-17T10:00:00.000Z'
    });
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/不把旧快照当作权威/u);
  });
});
