/**
 * Delegation display (A05, design B / 06a view).
 *
 * Presentation only: the delegation itself is decided by A04's RunStore and
 * A02's admission; this module maps the recorded state to one honest line. It
 * never creates a request key, never retries, never releases budget and never
 * turns an unknown outcome into success. Statuses follow the R-item wording:
 *
 * - accepted is not completed (R01/R02);
 * - a late cancel does not rewrite an already-completed result (R05);
 * - an unknown outcome stays unknown and is not re-sent under a new key (R03/R19);
 * - an expired result keeps a minimal receipt and is not replayed (R20).
 */

export type DelegationState =
  | 'offered'
  | 'accepted'
  | 'running'
  | 'waiting-question'
  | 'awaiting-resolution'
  | 'completed'
  | 'cancelled'
  | 'stopped-partial'
  | 'expired'
  | 'result-expired'
  | 'failed'
  | 'unknown'
  | 'rejected';

export interface DelegationView {
  /** Display label of the task; never contains ids, keys or paths. */
  subjectLabel: string;
  state: DelegationState;
  /** Target entry label, e.g. 桌面「办公室 Mac」. */
  targetLabel: string;
  /** Whether a budget reservation was made; the amount itself comes verbatim. */
  budgetReserved: string | null;
  /**
   * Budget association carried by the read wire. The amount is deliberately
   * NOT on that wire (the quota authority owns it), so an association is shown
   * as "linked", never as a reservation amount.
   */
  budgetReference?: string | null;
  /** Hard deadline as reported by the ledger (ISO string), when one exists. */
  deadline: string | null;
  /** Number of external side effects already performed, when known. */
  sideEffects: number | null;
  /**
   * A cancel was requested but the record has not converged yet. This is not
   * the same as cancelled: the result may still stand.
   */
  cancelRequested?: boolean;
}

export type DelegationTone = 'ready' | 'pending' | 'warning' | 'offline';

export interface DelegationSummary {
  label: string;
  tone: DelegationTone;
  detail: string;
}

function budgetDetail(view: DelegationView): string {
  if (view.budgetReserved !== null) return `预算预留 ${view.budgetReserved}`;
  if (view.budgetReference != null && view.budgetReference !== '') {
    // The read wire carries the association, never the reserved amount.
    return '已关联预算（金额见预算视图）';
  }
  return '未预留预算';
}

function deadlineDetail(view: DelegationView): string {
  return view.deadline === null ? '' : ` · 硬截止 ${view.deadline}`;
}

function cancelDetail(view: DelegationView): string {
  return view.cancelRequested === true ? ' · 已请求取消，等待收敛' : '';
}

export function delegationSummary(view: DelegationView): DelegationSummary {
  const target = view.targetLabel;
  const base = `${budgetDetail(view)}${deadlineDetail(view)}${cancelDetail(view)}`;
  switch (view.state) {
    case 'offered':
      return {
        label: `等待接单 · ${target}`,
        tone: 'pending',
        detail: `${view.subjectLabel} · ${base} · 尚未接单，不能当作已开始`
      };
    case 'accepted':
      return {
        label: `已接单 · ${target}`,
        tone: 'pending',
        detail: `${view.subjectLabel} · ${base} · 接单不等于完成`
      };
    case 'running':
      return {
        label: `执行中 · ${target}`,
        tone: 'pending',
        detail: `${view.subjectLabel} · ${base}`
      };
    case 'waiting-question':
      return {
        label: `等待回答 · ${target}`,
        tone: 'pending',
        detail: `${view.subjectLabel} · ${base} · 已提出的问题尚未回答，任务没有继续`
      };
    case 'awaiting-resolution':
      return {
        label: `等待收敛 · ${target}`,
        tone: 'pending',
        detail: `${view.subjectLabel} · ${base} · 结果已到达，最终状态仍在确认`
      };
    case 'completed':
      return {
        label: `已完成 · ${target}`,
        tone: 'ready',
        detail: `${view.subjectLabel} · ${base} · 以回执为准`
      };
    case 'cancelled':
      return {
        label: `已取消 · ${target}`,
        tone: 'offline',
        detail: `${view.subjectLabel} · ${base} · 取消晚到不改变已完成结果`
      };
    case 'stopped-partial':
      return {
        label: `已停止（含部分副作用）· ${target}`,
        tone: 'warning',
        detail: `${view.subjectLabel} · ${base} · 已发生的 ${view.sideEffects ?? '未知数量'} 项外部动作按事实记录`
      };
    case 'expired':
      return {
        label: `授权已过期 · ${target}`,
        tone: 'warning',
        detail: `${view.subjectLabel} · ${base} · 未接单任务不再执行，需要重新委托`
      };
    case 'result-expired':
      return {
        label: `结果已过期 · ${target}`,
        tone: 'warning',
        detail: `${view.subjectLabel} · ${base} · 仅保留最小回执，不重新运行`
      };
    case 'unknown':
      return {
        label: `结果未知 · ${target}`,
        tone: 'warning',
        detail: `${view.subjectLabel} · ${base} · 未自动重发或换 key，等待查询或人工确认`
      };
    case 'failed':
      return {
        label: `执行失败 · ${target}`,
        tone: 'offline',
        detail: `${view.subjectLabel} · ${base} · 失败不代表已回滚，已发生的动作按事实记录`
      };
    case 'rejected':
      return {
        label: `未被接单 · ${target}`,
        tone: 'offline',
        detail: `${view.subjectLabel} · ${base} · 目标拒绝或准入未通过`
      };
    default:
      return {
        label: `委托状态未知 · ${target}`,
        tone: 'warning',
        detail: `${view.subjectLabel} · ${base}`
      };
  }
}
