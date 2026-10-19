/**
 * Per-source failure banner (A05, design U03).
 *
 * When one source's credential expires or is revoked, the UI must treat it as
 * that connection's qualification only: no global "signed out" state, no
 * clearing of other sources, no forwarded global cookie. This helper returns
 * one scoped line — or `null` when nothing is wrong, so the caller renders
 * nothing at all.
 */

import { peerKindLabel, type PeerKind, type ViewSummary } from './connectionView';

export type SourceFailureReason = 'auth-expired' | 'network' | 'revoked' | 'forbidden';

export interface SourceFailureView {
  peerKind: PeerKind;
  peerLabel: string;
  reason: SourceFailureReason;
}

const REASON_LABEL: Record<SourceFailureReason, string> = {
  'auth-expired': '授权已失效',
  network: '连接中断',
  revoked: '已撤销授权',
  forbidden: '无访问资格'
};

function sourceName(view: SourceFailureView): string {
  return `${peerKindLabel(view.peerKind)}「${view.peerLabel}」`;
}

/**
 * `healthySources` is the number of other sources still usable. It is only
 * used to state the scope; the helper never decides access.
 */
export function sourceFailureSummary(
  failures: readonly SourceFailureView[],
  healthySources: number
): ViewSummary | null {
  if (failures.length === 0) return null;
  const affected = failures
    .map((failure) => `${sourceName(failure)}（${REASON_LABEL[failure.reason]}）`)
    .join('、');
  const scope =
    healthySources > 0
      ? `仅影响这些来源；其他 ${healthySources} 个来源与本机数据不受影响`
      : '仅影响这些来源；本机数据仍可用';
  if (failures.length === 1) {
    const [failure] = failures;
    return {
      label: `${sourceName(failure!)}${REASON_LABEL[failure!.reason]}`,
      tone: failure!.reason === 'network' ? 'pending' : 'warning',
      detail: scope
    };
  }
  return {
    label: `${failures.length} 个来源暂不可用`,
    tone: 'warning',
    detail: `${affected} · ${scope}`
  };
}
