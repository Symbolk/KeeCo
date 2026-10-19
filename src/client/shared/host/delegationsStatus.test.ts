import { describe, expect, it } from 'vitest';
import type { DelegationBudgetResponseDto, DelegationReadViewDto } from '@keeco/contracts';

import {
  budgetViewFromWire,
  delegationViewFromWire,
  describeDelegationBudget,
  describeDelegations,
  parseDelegationBudget,
  parseDelegations
} from './delegationsStatus';

function row(overrides: Partial<DelegationReadViewDto> = {}): DelegationReadViewDto {
  return {
    sessionId: 'session-1',
    delegationId: 'delegation-1',
    state: 'pending',
    taskPrompt: '整理季度报表',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    orderKey: 'order-1',
    targetScope: '桌面「办公室 Mac」',
    hardDeadline: 1_700_003_600_000,
    budgetReference: 'budget-1',
    cancelRequestedAt: null,
    ...overrides
  };
}

function budget(overrides: Partial<DelegationBudgetResponseDto> = {}): DelegationBudgetResponseDto {
  return {
    budgetReference: 'budget-1',
    settledCents: 500,
    actualCents: 500,
    deltaCents: 0,
    conservativeCount: 1,
    actualCount: 1,
    ...overrides
  };
}

describe('delegation read view parsing', () => {
  it('accepts the frozen route payload, including an empty list', () => {
    expect(parseDelegations({ delegations: [] })).toEqual([]);
    expect(parseDelegations({ delegations: [row()] })).toHaveLength(1);
  });

  it('rejects a drifted payload whole instead of rendering part of it', () => {
    expect(() => parseDelegations([row()])).toThrow('delegations_view_invalid');
    expect(() => parseDelegations({ delegations: [row({ state: 'unknown' as never })] })).toThrow(
      'delegations_view_invalid'
    );
    expect(() => parseDelegations({ delegations: [row(), { delegationId: '' }] })).toThrow(
      'delegations_view_invalid'
    );
  });

  it('rejects a budget payload with missing numbers', () => {
    expect(parseDelegationBudget(budget()).settledCents).toBe(500);
    expect(() => parseDelegationBudget({ budgetReference: 'b' })).toThrow(
      'delegation_budget_view_invalid'
    );
  });
});

describe('delegation wire mapping', () => {
  it('maps every frozen state without inventing an unknown', () => {
    const states = [
      'pending',
      'dispatched',
      'waiting_question',
      'awaiting_resolution',
      'settled',
      'failed',
      'canceled'
    ] as const;
    const mapped = states.map((state) => delegationViewFromWire(row({ state })).state);
    expect(mapped).toEqual([
      'offered',
      'running',
      'waiting-question',
      'awaiting-resolution',
      'completed',
      'failed',
      'cancelled'
    ]);
  });

  it('does not turn an old dispatched record into an unknown outcome', () => {
    const view = delegationViewFromWire(row({ state: 'dispatched', updatedAt: 0 }));
    expect(view.state).toBe('running');
  });

  it('never claims a budget amount or side-effect count the wire does not carry', () => {
    const view = delegationViewFromWire(row());
    expect(view.budgetReserved).toBeNull();
    expect(view.sideEffects).toBeNull();
    expect(view.budgetReference).toBe('budget-1');
  });

  it('keeps a cancel request distinct from a cancellation', () => {
    const view = delegationViewFromWire(
      row({ state: 'dispatched', cancelRequestedAt: 1_700_000_200_000 })
    );
    expect(view.state).toBe('running');
    expect(view.cancelRequested).toBe(true);
    const display = describeDelegations([row({ state: 'dispatched', cancelRequestedAt: 1 })]);
    expect(display.rows[0]?.summary.detail).toContain('已请求取消');
  });

  it('formats an epoch deadline as ISO and keeps absent fields absent', () => {
    expect(delegationViewFromWire(row()).deadline).toBe('2023-11-14T23:13:20.000Z');
    const empty = delegationViewFromWire(
      row({ hardDeadline: null, targetScope: null, budgetReference: null, orderKey: null })
    );
    expect(empty.deadline).toBeNull();
    expect(empty.targetLabel).toBe('未记录目标设备');
    expect(empty.budgetReference).toBeNull();
  });
});

describe('delegation list display', () => {
  it('reports an empty list as normal, not as a failure', () => {
    const display = describeDelegations([]);
    expect(display).toMatchObject({ open: 0, total: 0 });
    expect(display.summary).toMatchObject({ label: '暂无委托', tone: 'ready' });
  });

  it('lets the most severe row set the list tone', () => {
    const display = describeDelegations([
      row({ delegationId: 'a' }),
      row({ delegationId: 'b', state: 'failed' })
    ]);
    expect(display.summary.tone).toBe('offline');
    expect(display.total).toBe(2);
  });
});

describe('budget reconciliation mapping', () => {
  it('reports a reference with no usage facts instead of a zero balance', () => {
    const display = describeDelegationBudget(
      budget({
        settledCents: 0,
        actualCents: 0,
        deltaCents: 0,
        conservativeCount: 0,
        actualCount: 0
      })
    );
    expect(display.label).toContain('无使用记录');
    expect(display.numbers).toMatchObject({ settledCents: 0, actualCents: 0 });
  });

  it('shows a conservative settlement while no real bill exists', () => {
    const view = budgetViewFromWire(budget({ actualCents: 0, deltaCents: -500, actualCount: 0 }));
    expect(view.state).toBe('settled-conservative');
    expect(view.settledAmount).toBe('500 分');
    expect(view.reservedAmount).toBeNull();
  });

  it('registers a difference as pending without rewriting the original', () => {
    const view = budgetViewFromWire(
      budget({ settledCents: 500, actualCents: 800, deltaCents: 300 })
    );
    expect(view.state).toBe('adjustment-pending');
    expect(view.adjustmentAmount).toBe('300 分');
    expect(view.linkLabel).toBe('budget-1');
  });

  it('reports an exact bill as adjusted with no separate difference', () => {
    const view = budgetViewFromWire(budget());
    expect(view.state).toBe('adjusted');
    expect(view.adjustmentAmount).toBeNull();
  });
});
