/**
 * Delegation + budget read wiring (A05, design B/06a and D/06b).
 *
 * The first real consumers of A01's two frozen read routes:
 *
 *   GET /api/v1/delegations?limit=<1..200>&list=open|recent
 *   GET /api/v1/delegation-budget?reference=<budgetReference>
 *
 * Everything shown comes verbatim from those DTOs; this module derives no
 * balance, no state and no amount:
 *
 *  - the wire's seven-value vocabulary maps 1:1 onto display states, and
 *    nothing is inferred from age (`dispatched` stays "running", it does not
 *    become "unknown" because it is old);
 *  - a reservation AMOUNT is not on the wire, so an association renders as
 *    "linked" and the amount is left to the budget view;
 *  - side-effect counts are not on the wire, so the display says "unknown
 *    quantity" rather than 0;
 *  - `cancelRequestedAt` is a request, not a cancellation; the row says so.
 */

import { useQuery } from '@tanstack/react-query';
import {
  delegationBudgetResponseSchema,
  delegationsResponseSchema,
  type DelegationBudgetResponseDto,
  type DelegationReadViewDto
} from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import {
  delegationSummary,
  type DelegationState,
  type DelegationSummary,
  type DelegationTone,
  type DelegationView
} from './delegationView';
import {
  budgetReconciliationSummary,
  type BudgetReconciliationView,
  type BudgetSummary,
  type BudgetReconciliationState
} from './budgetView';
import type { ViewSummary } from './connectionView';

export const DELEGATIONS_PATH = '/api/v1/delegations';
export const DELEGATION_BUDGET_PATH = '/api/v1/delegation-budget';

/** Strict boundary: one drifted row rejects the whole payload. */
export function parseDelegations(value: unknown): readonly DelegationReadViewDto[] {
  const parsed = delegationsResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('delegations_view_invalid');
  return parsed.data.delegations;
}

export function parseDelegationBudget(value: unknown): DelegationBudgetResponseDto {
  const parsed = delegationBudgetResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('delegation_budget_view_invalid');
  return parsed.data;
}

/**
 * The sessions domain's own state vocabulary, mapped onto the display states.
 * This is the one place the two vocabularies meet; every value is present, so
 * a new wire state would fail the type check instead of falling through.
 */
const WIRE_STATE: Record<DelegationReadViewDto['state'], DelegationState> = {
  pending: 'offered',
  dispatched: 'running',
  waiting_question: 'waiting-question',
  awaiting_resolution: 'awaiting-resolution',
  settled: 'completed',
  failed: 'failed',
  canceled: 'cancelled'
};

/** Collapse and bound the task prompt; ids and paths never enter the label. */
function promptLabel(text: string): string {
  const collapsed = text.replace(/\s+/gu, ' ').trim();
  if (collapsed === '') return '未记录任务';
  return collapsed.length > 40 ? `${collapsed.slice(0, 39)}…` : collapsed;
}

export function delegationViewFromWire(dto: DelegationReadViewDto): DelegationView {
  return {
    subjectLabel: promptLabel(dto.taskPrompt),
    state: WIRE_STATE[dto.state],
    targetLabel: dto.targetScope ?? '未记录目标设备',
    // The wire carries an association, never a reserved amount or a
    // side-effect count; both are rendered as explicitly unknown.
    budgetReserved: null,
    budgetReference: dto.budgetReference,
    deadline: dto.hardDeadline === null ? null : new Date(dto.hardDeadline).toISOString(),
    sideEffects: null,
    cancelRequested: dto.cancelRequestedAt !== null
  };
}

export interface DelegationRow {
  /** Stable row key; the record's own delegation id. */
  id: string;
  sessionId: string;
  view: DelegationView;
  summary: DelegationSummary;
  updatedAt: number;
}

export interface DelegationsDisplay {
  summary: ViewSummary;
  rows: readonly DelegationRow[];
  open: number;
  total: number;
}

const TONE_SEVERITY: Record<DelegationTone, number> = {
  ready: 0,
  pending: 1,
  offline: 2,
  warning: 3
};

export function describeDelegations(views: readonly DelegationReadViewDto[]): DelegationsDisplay {
  const rows: DelegationRow[] = views.map((dto) => {
    const view = delegationViewFromWire(dto);
    return {
      id: dto.delegationId,
      sessionId: dto.sessionId,
      view,
      summary: delegationSummary(view),
      updatedAt: dto.updatedAt
    };
  });
  const open = rows.filter(
    (row) => row.summary.tone !== 'ready' && row.summary.tone !== 'offline'
  ).length;
  const worst = rows.reduce<DelegationTone>(
    (tone, row) =>
      TONE_SEVERITY[row.summary.tone] > TONE_SEVERITY[tone] ? row.summary.tone : tone,
    'ready'
  );
  const summary: ViewSummary =
    rows.length === 0
      ? {
          label: '暂无委托',
          tone: 'ready',
          detail: '没有进行中或最近完成的跨设备委托'
        }
      : {
          label: `${rows.length} 项委托`,
          tone: worst,
          detail: `${open} 项未达终态 · 每一项以各自回执为准`
        };
  return { summary, rows, open, total: rows.length };
}

/** Amounts arrive as integer cents; currency is not on the wire. */
function amountLabel(cents: number): string {
  return `${cents} 分`;
}

export function budgetViewFromWire(dto: DelegationBudgetResponseDto): BudgetReconciliationView {
  const hasActual = dto.actualCount > 0;
  const hasConservative = dto.conservativeCount > 0;
  const state: BudgetReconciliationState =
    !hasActual && !hasConservative
      ? 'no-usage'
      : hasActual && dto.deltaCents !== 0
        ? 'adjustment-pending'
        : hasActual
          ? 'adjusted'
          : 'settled-conservative';
  return {
    subjectLabel: dto.budgetReference,
    state,
    // No reserved amount exists on this wire; the quota authority owns it.
    reservedAmount: null,
    settledAmount: hasConservative || hasActual ? amountLabel(dto.settledCents) : null,
    adjustmentAmount: hasActual && dto.deltaCents !== 0 ? amountLabel(dto.deltaCents) : null,
    linkLabel: dto.budgetReference
  };
}

export interface DelegationBudgetDisplay extends BudgetSummary {
  /** The summary numbers exactly as the ledger reported them. */
  numbers: {
    settledCents: number;
    actualCents: number;
    deltaCents: number;
    conservativeCount: number;
    actualCount: number;
  };
}

export function describeDelegationBudget(
  dto: DelegationBudgetResponseDto
): DelegationBudgetDisplay {
  return {
    ...budgetReconciliationSummary(budgetViewFromWire(dto)),
    numbers: {
      settledCents: dto.settledCents,
      actualCents: dto.actualCents,
      deltaCents: dto.deltaCents,
      conservativeCount: dto.conservativeCount,
      actualCount: dto.actualCount
    }
  };
}

/**
 * Reads the delegation list for the signed-in actor. `open` is work in flight;
 * `recent` includes receipts. A missing surface (a host without the
 * delegation composition) answers 404 and the caller renders nothing.
 */
export function useDelegations(enabled: boolean, list: 'open' | 'recent' = 'open', limit = 50) {
  return useQuery({
    queryKey: ['delegations-view', list, limit],
    enabled,
    retry: false,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      // Query parameters go through `query`: the client refuses a literal
      // `?` in the path for the same-origin API.
      const raw = await apiRequest<unknown>(DELEGATIONS_PATH, { signal, query: { list, limit } });
      return describeDelegations(parseDelegations(raw));
    }
  });
}

/**
 * Reads ONE budget reference's reconciliation. Disabled without a reference:
 * the route requires one and there is no "all budgets" face on this wire.
 */
export function useDelegationBudget(reference: string | null) {
  return useQuery({
    queryKey: ['delegation-budget-view', reference],
    enabled: reference !== null && reference !== '',
    retry: false,
    staleTime: 15_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (reference === null || reference === '') {
        throw new Error('delegation_budget_reference_missing');
      }
      const raw = await apiRequest<unknown>(DELEGATION_BUDGET_PATH, {
        signal,
        query: { reference }
      });
      return describeDelegationBudget(parseDelegationBudget(raw));
    }
  });
}
