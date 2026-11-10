/**
 * Account merge port (B batch, EC-03b) — the identity-domain account-row
 * merge referenced by interfaces.md §9.1: the sync/claim layer (A03, C batch)
 * owns transport and cross-authority evidence; when its conclusion is "these
 * two identity rows are one account", the merge itself runs through THIS port
 * (interfaces.md §9.1: "identity 行（A02 域）的账号合并走 A02 端口").
 *
 * Guarantees (I04/I14/I15):
 * - Accounts are identified ONLY by resolving presented session tokens —
 *   never by self-reported ids (I07/I14).
 * - Proposing and confirming a plan change nothing else; before confirmation
 *   either side can cancel with zero effects (I04 确认前取消双方不变).
 * - Execution runs receipted steps; an interrupted execution resumes from the
 *   first missing receipt (forward recovery, I04).
 * - The replaced account is retired — sessions revoked, credential unusable,
 *   device credential generations retired — and permissions are NOT merged:
 *   the survivor keeps exactly its own bindings (I15).
 * - Old account ids resolve to the survivor forever after, with the merge
 *   timestamp, so historical references never dangle.
 */

export type AccountMergeStatus = 'proposed' | 'confirmed' | 'executing' | 'completed' | 'cancelled';

export const ACCOUNT_MERGE_STEPS = ['history', 'retire-source', 'audit'] as const;
export type AccountMergeStep = (typeof ACCOUNT_MERGE_STEPS)[number];

/** Proof of control of one account: a live session token presented by that side. */
export interface AccountMergeProof {
  token: string;
}

export interface AccountMergePlanView {
  planId: string;
  sourceAccountId: string;
  targetAccountId: string;
  status: AccountMergeStatus;
  note: string | null;
  proposedAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  completedAt: string | null;
  receipts: { step: AccountMergeStep; at: string; detail: Record<string, unknown> }[];
}

export interface AccountMergeExecution extends AccountMergePlanView {
  executed: AccountMergeStep[];
}

export interface AccountMergeResolution {
  accountId: string;
  mergedAt: string;
}

export type AccountMergeErrorCode =
  | 'MERGE_PLAN_NOT_FOUND'
  | 'MERGE_PROOF_REQUIRED'
  | 'MERGE_PROOF_MISMATCH'
  | 'MERGE_SAME_ACCOUNT'
  | 'MERGE_INVALID_STATE'
  | 'MERGE_HISTORY_CONFLICT'
  | 'MERGE_BACKEND_UNAVAILABLE';

export class AccountMergeError extends Error {
  constructor(
    readonly code: AccountMergeErrorCode,
    readonly statusCode = 400
  ) {
    super(
      {
        MERGE_PLAN_NOT_FOUND: '未找到该账号合并计划。',
        MERGE_PROOF_REQUIRED: '账号合并需要双方有效的会话证明。',
        MERGE_PROOF_MISMATCH: '会话证明与该合并计划的账号不一致。',
        MERGE_SAME_ACCOUNT: '不能把账号合并到自身。',
        MERGE_INVALID_STATE: '该合并计划当前状态不允许此操作。',
        MERGE_HISTORY_CONFLICT: '该账号已被并入其他账号，不能再次并入。',
        MERGE_BACKEND_UNAVAILABLE: '账号合并后端不可用。'
      }[code]
    );
  }
}

export interface AccountMergePort {
  /** Record intent with both sides' proofs. Changes nothing else. */
  propose(input: {
    sourceProof: AccountMergeProof;
    targetProof: AccountMergeProof;
    note?: string;
  }): Promise<AccountMergePlanView>;

  /** Dual confirmation: BOTH proofs presented again, still live, still matching. */
  confirm(input: {
    planId: string;
    sourceProof: AccountMergeProof;
    targetProof: AccountMergeProof;
  }): Promise<AccountMergePlanView>;

  /** Cancel a plan that has not started executing. Zero effects on either account. */
  cancel(input: { planId: string; proof: AccountMergeProof }): Promise<AccountMergePlanView>;

  /** Run the receipted steps (idempotent; resumes after an interruption). */
  execute(input: { planId: string }): Promise<AccountMergeExecution>;

  plan(planId: string): Promise<AccountMergePlanView | null>;

  /** Historical-ID resolution: any known old id → the surviving account. */
  resolveAccountId(accountId: string): Promise<AccountMergeResolution | null>;
}
