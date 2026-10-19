import { describe, expect, it } from 'vitest';

import { delegationSummary, type DelegationView } from './delegationView';

const delegation = (overrides: Partial<DelegationView> = {}): DelegationView => ({
  subjectLabel: '整理季度报表',
  state: 'offered',
  targetLabel: '桌面「办公室 Mac」',
  budgetReserved: '5',
  deadline: '2026-10-18T09:00:00.000Z',
  sideEffects: null,
  ...overrides
});

describe('delegation summary', () => {
  it('does not treat a pending offer as started', () => {
    const summary = delegationSummary(delegation());
    expect(summary).toMatchObject({ tone: 'pending' });
    expect(summary.label).toContain('等待接单');
    expect(summary.detail).toMatch(/不能当作已开始/u);
  });

  it('does not treat accepted as completed', () => {
    const summary = delegationSummary(delegation({ state: 'accepted' }));
    expect(summary.label).toContain('已接单');
    expect(summary.label).not.toContain('已完成');
    expect(summary.detail).toMatch(/接单不等于完成/u);
  });

  it('reports completion only with a receipt', () => {
    const summary = delegationSummary(delegation({ state: 'completed' }));
    expect(summary).toMatchObject({ tone: 'ready' });
    expect(summary.detail).toMatch(/以回执为准/u);
  });

  it('distinguishes a late cancel from an already-completed result', () => {
    const summary = delegationSummary(delegation({ state: 'cancelled' }));
    expect(summary).toMatchObject({ tone: 'offline' });
    expect(summary.detail).toMatch(/取消晚到不改变已完成结果/u);
  });

  it('keeps already-performed side effects visible when a run stops', () => {
    const summary = delegationSummary(delegation({ state: 'stopped-partial', sideEffects: 2 }));
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toContain('2 项外部动作');
  });

  it('shows an expired authorization as needing a new delegation', () => {
    const summary = delegationSummary(delegation({ state: 'expired' }));
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/需要重新委托/u);
  });

  it('keeps an expired result from being replayed', () => {
    const summary = delegationSummary(delegation({ state: 'result-expired' }));
    expect(summary.label).toContain('结果已过期');
    expect(summary.detail).toMatch(/不重新运行/u);
  });

  it('never resends an unknown outcome under a new key', () => {
    const summary = delegationSummary(delegation({ state: 'unknown' }));
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.detail).toMatch(/未自动重发或换 key/u);
  });

  it('shows rejection as not accepted, without a budget claim', () => {
    const summary = delegationSummary(delegation({ state: 'rejected', budgetReserved: null }));
    expect(summary).toMatchObject({ tone: 'offline' });
    expect(summary.label).toContain('未被接单');
    expect(summary.detail).toContain('未预留预算');
  });

  it('omits the deadline line when no hard deadline was recorded', () => {
    const summary = delegationSummary(delegation({ deadline: null }));
    expect(summary.detail).not.toContain('硬截止');
  });
});
