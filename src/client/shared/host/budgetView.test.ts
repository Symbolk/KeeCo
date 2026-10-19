import { describe, expect, it } from 'vitest';

import { budgetReconciliationSummary, type BudgetReconciliationView } from './budgetView';

const entry = (overrides: Partial<BudgetReconciliationView> = {}): BudgetReconciliationView => ({
  subjectLabel: '周报整理',
  state: 'reserved',
  reservedAmount: '10',
  settledAmount: null,
  adjustmentAmount: null,
  linkLabel: null,
  ...overrides
});

describe('budget reconciliation summary', () => {
  it('keeps a reservation pending while the outcome is unconfirmed', () => {
    const summary = budgetReconciliationSummary(entry());
    expect(summary).toMatchObject({ label: '已预留 · 周报整理', tone: 'pending' });
    expect(summary.detail).toMatch(/预留不释放/u);
    expect(summary.detail).not.toMatch(/已花/u);
  });

  it('shows a conservative settlement without claiming the exact charge', () => {
    const summary = budgetReconciliationSummary(
      entry({ state: 'settled-conservative', settledAmount: '7' })
    );
    expect(summary.tone).toBe('pending');
    expect(summary.detail).toMatch(/不高于预留/u);
    expect(summary.detail).toContain('预留 10');
    expect(summary.detail).toContain('已结算 7');
  });

  it('registers a pending difference without touching the account', () => {
    const summary = budgetReconciliationSummary(
      entry({ state: 'adjustment-pending', settledAmount: '7', adjustmentAmount: '1.5' })
    );
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.label).toContain('差额待处理');
    expect(summary.detail).toContain('差额 1.5');
    expect(summary.detail).toMatch(/账本未改动/u);
  });

  it('shows an idempotent adjustment alongside the kept original settlement', () => {
    const summary = budgetReconciliationSummary(
      entry({
        state: 'adjusted',
        settledAmount: '7',
        adjustmentAmount: '1.5',
        linkLabel: '预留 01H'
      })
    );
    expect(summary).toMatchObject({ tone: 'ready' });
    expect(summary.label).toContain('已按原关联调整');
    expect(summary.detail).toContain('关联 预留 01H');
    expect(summary.detail).toMatch(/原结算记录保留/u);
  });

  it('never presents an unknown charge as spent or released', () => {
    const summary = budgetReconciliationSummary(entry({ state: 'unknown' }));
    expect(summary).toMatchObject({ tone: 'warning' });
    expect(summary.label).toContain('费用未知');
    expect(summary.detail).toMatch(/既不算已花也不算已释放/u);
  });

  it('renders missing amounts as a dash rather than zero', () => {
    const summary = budgetReconciliationSummary(entry({ state: 'reserved', reservedAmount: '—' }));
    expect(summary.detail).toContain('预留 —');
    expect(summary.detail).not.toContain('预留 0');
  });
});
