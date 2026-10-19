/**
 * Budget reconciliation display (A05, design D / 06b).
 *
 * Presentation only. The ledger is authoritative (A03/A04); this module never
 * computes a balance, never releases a reservation and never turns an
 * unproven outcome into "spent" or "free". Wording follows R21/R24:
 *
 * - an unknown call keeps its reservation until the end is proven;
 * - a proven end may settle conservatively (no larger than reserved);
 * - a later real bill is adjusted idempotently against the original link, and
 *   the adjustment is shown separately, never as a rewritten original;
 * - without adjustment capability the difference is registered as pending —
 *   the account is not changed.
 */

export type BudgetReconciliationState =
  'no-usage' | 'reserved' | 'settled-conservative' | 'adjustment-pending' | 'adjusted' | 'unknown';

export interface BudgetReconciliationView {
  /** Display name of the run or delegation this entry belongs to. */
  subjectLabel: string;
  state: BudgetReconciliationState;
  /** Currency-neutral amount strings come verbatim from the ledger. */
  reservedAmount: string | null;
  settledAmount: string | null;
  adjustmentAmount: string | null;
  /** Original reservation id link, used only to correlate the adjustment. */
  linkLabel: string | null;
}

export type BudgetTone = 'ready' | 'pending' | 'warning' | 'offline';

export interface BudgetSummary {
  label: string;
  tone: BudgetTone;
  detail: string;
}

const AMOUNT = (value: string | null): string => (value === null ? '—' : value);

export function budgetReconciliationSummary(view: BudgetReconciliationView): BudgetSummary {
  const base = `预留 ${AMOUNT(view.reservedAmount)} · 已结算 ${AMOUNT(view.settledAmount)}`;
  switch (view.state) {
    case 'no-usage':
      return {
        label: `无使用记录 · ${view.subjectLabel}`,
        tone: 'pending',
        detail: '账本中这个预算引用没有任何使用事实（从未使用，或引用写错）；不推断余额'
      };
    case 'reserved':
      return {
        label: `已预留 · ${view.subjectLabel}`,
        tone: 'pending',
        detail: `${base} · 结果未确认，预留不释放`
      };
    case 'settled-conservative':
      return {
        label: `保守结算 · ${view.subjectLabel}`,
        tone: 'pending',
        detail: `${base} · 已证明结束，按不高于预留结算`
      };
    case 'adjustment-pending':
      return {
        label: `差额待处理 · ${view.subjectLabel}`,
        tone: 'warning',
        detail: `${base} · 差额 ${AMOUNT(view.adjustmentAmount)} 尚未调整，账本未改动`
      };
    case 'adjusted':
      return {
        label: `已按原关联调整 · ${view.subjectLabel}`,
        tone: 'ready',
        detail: `${base} · 调整 ${AMOUNT(view.adjustmentAmount)}${
          view.linkLabel === null ? '' : ` · 关联 ${view.linkLabel}`
        }（原结算记录保留）`
      };
    case 'unknown':
      return {
        label: `费用未知 · ${view.subjectLabel}`,
        tone: 'warning',
        detail: `${base} · 结束未证明，既不算已花也不算已释放`
      };
    default:
      return {
        label: `预算状态未知 · ${view.subjectLabel}`,
        tone: 'warning',
        detail: base
      };
  }
}
