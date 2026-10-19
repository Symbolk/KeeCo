/**
 * Account-claim client face (B/05a identity claim, EC-05c/DTO mirror).
 *
 * The wire is A03's claim plan/execute/read trio, mounted by A01 at
 * `/api/v1/account-claims/{plan,execute,:planId}`. Three honesty rules shape
 * this module:
 *
 * 1. The client supplies only facts it can actually own: the two identity
 *    sides, the remote attestation triple, the two sides' model preferences
 *    and `createdAt`. Both planner enumerations — sync cursors and unsent
 *    writes — are SERVER-DERIVED from the authenticated principal through
 *    A03's sync ports; the request DTO carries neither, so a client that
 *    under-reported its source cannot obtain a "complete" claim plan. The
 *    `provenSameHuman` body flag is overwritten from the proof face and is
 *    never a client attestation. This module still validates an assembled
 *    request against the frozen schema before sending it.
 * 2. `survivor` is an EXPLICIT human decision (which account stays alive).
 *    A03's `ClaimPreferencePort` carries model-default preferences only; it is
 *    never a source of identity or survivor facts, so nothing here derives
 *    the survivor from a preference read. The decision rides the execute
 *    face's `claimControl` block together with both sides' live control
 *    proofs — supplied by the host (desktop main process / native shell), not
 *    synthesized by a renderer. An execute without that block never reaches
 *    the identity merge, so this module refuses to build one.
 * 3. Receipts are per step and may be `skipped`/`failed`. A `completed` run
 *    means every planned reference step was applied — never that an identity
 *    merge happened, and never that the retired side lost its data.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SYNC_TRANSPORT_PROTOCOL_VERSION,
  accountClaimExecuteRequestSchema,
  accountClaimPlanRequestSchema,
  accountClaimPlanResponseSchema,
  accountClaimReadResponseSchema,
  accountClaimRunResponseSchema,
  type AccountClaimExecuteRequestDto,
  type AccountClaimPlanDto,
  type AccountClaimPlanRequestDto,
  type AccountClaimPlanResponseDto,
  type AccountClaimReadResponseDto,
  type AccountClaimReceiptDto,
  type AccountClaimRunResponseDto,
  type AccountClaimStepActionDto,
  type ClaimControlDto
} from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import type { ViewSummary, ViewTone } from './connectionView';

export const ACCOUNT_CLAIM_PLAN_PATH = '/api/v1/account-claims/plan';
export const ACCOUNT_CLAIM_EXECUTE_PATH = '/api/v1/account-claims/execute';
export async function claimRemoteAccount(input: {
  targetScope: string;
  materialId: string;
  token: string;
  planId?: string;
  confirmAccountId?: string;
}): Promise<{ status: string; accountId?: string; plan?: AccountClaimPlanDto }> {
  return apiRequest('/api/v1/account-claims/remote', { method: 'POST', body: input });
}
export const accountClaimPath = (planId: string): string =>
  `/api/v1/account-claims/${encodeURIComponent(planId)}`;

/* -------------------------------------------------------------------------- */
/* Survivor: a human choice, never derived facts                               */
/* -------------------------------------------------------------------------- */

/** Which side of the claim keeps its identity after the merge. */
export type ClaimSurvivor = 'local' | 'remote';

export interface ClaimSurvivorOption {
  readonly value: ClaimSurvivor;
  readonly label: string;
  readonly detail: string;
}

/**
 * The two choices as the user must see them. There is deliberately no
 * default: the UI cannot preselect a survivor, and no preference read may be
 * turned into one (A03's `ClaimPreferencePort` answers model-default
 * preferences only).
 */
export const CLAIM_SURVIVOR_OPTIONS: readonly ClaimSurvivorOption[] = [
  {
    value: 'local',
    label: '保留本机账号',
    detail: '本机账号继续存在；外部账号退役，其历史 id 之后一律解析到本机账号'
  },
  {
    value: 'remote',
    label: '保留外部账号',
    detail: '外部账号继续存在；本机账号退役，本机默认登录改为外部账号'
  }
];

export function describeSurvivor(choice: ClaimSurvivor): ViewSummary {
  const option = CLAIM_SURVIVOR_OPTIONS.find((item) => item.value === choice);
  return {
    label: `保留${choice === 'local' ? '本机' : '外部'}账号`,
    tone: 'warning',
    detail: `${option?.detail ?? ''} · 这是人工决定，不随模型偏好自动改变`
  };
}

/* -------------------------------------------------------------------------- */
/* Strict boundaries                                                          */
/* -------------------------------------------------------------------------- */

export function parseClaimPlanResponse(value: unknown): AccountClaimPlanResponseDto {
  const parsed = accountClaimPlanResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('account_claim_plan_invalid');
  return parsed.data;
}

export function parseClaimRunResponse(value: unknown): AccountClaimRunResponseDto {
  const parsed = accountClaimRunResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('account_claim_run_invalid');
  return parsed.data;
}

export function parseClaimReadResponse(value: unknown): AccountClaimReadResponseDto {
  const parsed = accountClaimReadResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('account_claim_read_invalid');
  return parsed.data;
}

/**
 * Validate a request the caller assembled from real facts before it leaves
 * the browser. The caller can only name the two identity sides, the remote
 * attestation triple, the two preferences and the planning time — the open
 * intents and sync cursors are server-derived, so there is nothing here to
 * pad or omit. A body that still carries the retired enumerations is refused
 * by the frozen schema rather than forwarded.
 */
export function buildAccountClaimPlanRequest(
  input: AccountClaimPlanRequestDto
): AccountClaimPlanRequestDto {
  const parsed = accountClaimPlanRequestSchema.safeParse({
    protocolVersion: SYNC_TRANSPORT_PROTOCOL_VERSION,
    ...input
  });
  if (!parsed.success) throw new Error('account_claim_request_invalid');
  return parsed.data;
}

/**
 * The execute body. `plan` must be the plan `/plan` returned, echoed
 * verbatim: the route reads the durable plan back by `planId` and executes
 * only that, so a locally edited plan is refused (`409
 * claim_plan_shape_mismatch`) instead of running. The `claimControl` block is
 * REQUIRED here even though the wire makes it optional: without it the server
 * executes the sync steps and never consults the survivor decision, which
 * would turn an unstated human choice into an implicit one. The block's tokens
 * and remote attestation come from the host that owns them; a renderer must
 * not mint placeholders.
 */
export function buildAccountClaimExecuteRequest(input: {
  plan: AccountClaimPlanDto;
  claimControl: ClaimControlDto;
}): AccountClaimExecuteRequestDto {
  const parsed = accountClaimExecuteRequestSchema.safeParse({
    protocolVersion: SYNC_TRANSPORT_PROTOCOL_VERSION,
    plan: input.plan,
    claimControl: input.claimControl
  });
  if (!parsed.success) throw new Error('account_claim_execute_invalid');
  return parsed.data;
}

/* -------------------------------------------------------------------------- */
/* Display                                                                    */
/* -------------------------------------------------------------------------- */

const ACTION_LABEL: Record<AccountClaimStepActionDto, string> = {
  'drop-checkpoint': '删除同步游标',
  'supersede-intent': '作废旧身份的待提交改动',
  'move-preference': '迁移个人模型偏好',
  'keep-target-preference': '保留目标偏好'
};

const ACTION_DETAIL: Record<AccountClaimStepActionDto, string> = {
  'drop-checkpoint': '游标绑定旧身份，目标端按新快照重建',
  'supersede-intent': '旧身份下的改动不重放，需要在目标账号下重新提交',
  'move-preference': '仅当目标没有偏好时迁移；源偏好不覆盖目标',
  'keep-target-preference': '两边偏好不同，目标保持权威，源偏好仅作证据'
};

export interface ClaimStepView {
  stepId: string;
  label: string;
  action: AccountClaimStepActionDto;
  detail: string;
}

export interface ClaimPlanView {
  planId: string;
  summary: ViewSummary;
  fromAccountId: string;
  toAccountId: string;
  digest: string;
  steps: readonly ClaimStepView[];
}

export function describeClaimPlan(plan: AccountClaimPlanDto): ClaimPlanView {
  const steps = plan.steps.map((step) => ({
    stepId: step.stepId,
    label: ACTION_LABEL[step.action],
    action: step.action,
    detail: `${step.resourceKind} · ${step.resourceId} — ${step.detail || ACTION_DETAIL[step.action]}`
  }));
  return {
    planId: plan.planId,
    fromAccountId: plan.from.accountId,
    toAccountId: plan.to.accountId,
    digest: plan.digest,
    summary: {
      label: steps.length === 0 ? '没有需要迁移的引用' : `认领计划：${steps.length} 个引用步骤`,
      tone: steps.length === 0 ? 'ready' : 'pending',
      detail:
        steps.length === 0
          ? '两账号之间没有游标、待提交改动或个人偏好需要移动；账号归属本身仍以人工决定为准'
          : `从 ${plan.from.accountId} 到 ${plan.to.accountId} · 只迁移同步引用，不合并权限、不改资源归属`
    },
    steps
  };
}

export interface ClaimRefusalView {
  reason: string;
  blockers: readonly string[];
  summary: ViewSummary;
}

/** A refusal is shown verbatim; blockers are never collapsed into a guess. */
export function describeClaimRefusal(response: {
  reason: string;
  blockers: readonly string[];
}): ClaimRefusalView {
  return {
    reason: response.reason,
    blockers: response.blockers,
    summary: {
      label: '认领被拒绝',
      tone: 'warning',
      detail:
        response.blockers.length === 0
          ? response.reason
          : `${response.reason} · 原因：${response.blockers.join('；')}`
    }
  };
}

const RECEIPT_LABEL: Record<AccountClaimReceiptDto['status'], string> = {
  applied: '已应用',
  skipped: '已跳过',
  failed: '失败'
};

const RECEIPT_TONE: Record<AccountClaimReceiptDto['status'], ViewTone> = {
  applied: 'ready',
  skipped: 'pending',
  failed: 'offline'
};

export interface ClaimReceiptView {
  stepId: string;
  label: string;
  tone: ViewTone;
  detail: string;
}

/**
 * One receipt line. `failed` stays failed (the step can be re-driven) and
 * `skipped` is not a success: the executor skips work it already applied or
 * could not find.
 */
export function describeClaimReceipt(receipt: AccountClaimReceiptDto): ClaimReceiptView {
  return {
    stepId: receipt.stepId,
    label: `${ACTION_LABEL[receipt.action]} · ${RECEIPT_LABEL[receipt.status]}`,
    tone: RECEIPT_TONE[receipt.status],
    detail:
      receipt.status === 'skipped'
        ? `此前已应用或目标不存在${receipt.detail ? ` · ${receipt.detail}` : ''}`
        : (receipt.detail ?? ACTION_DETAIL[receipt.action])
  };
}

export interface ClaimRunView {
  planId: string;
  status: 'completed' | 'partial';
  summary: ViewSummary;
  receipts: readonly ClaimReceiptView[];
}

/**
 * `plannedSteps` lets a caller who holds the plan distinguish "some steps have
 * not run yet" from "some steps failed". Without it the partial line reports
 * failures only.
 */
export function describeClaimRun(
  run: AccountClaimRunResponseDto,
  plannedSteps?: readonly { stepId: string }[]
): ClaimRunView {
  const receipts = run.receipts.map(describeClaimReceipt);
  const failed = run.receipts.filter((receipt) => receipt.status === 'failed').length;
  // A step "has not run" only when no receipt mentions it at all; a failed
  // receipt is a run that happened, so it counts as failed, never as pending.
  const recorded = new Set(run.receipts.map((receipt) => receipt.stepId));
  const pending =
    plannedSteps === undefined
      ? 0
      : plannedSteps.filter((step) => !recorded.has(step.stepId)).length;
  return {
    planId: run.planId,
    status: run.status,
    summary:
      run.status === 'completed'
        ? {
            label: `引用迁移完成（${receipts.length} 步）`,
            tone: 'ready',
            detail: '每个计划的引用步骤都已应用或确认无需应用 · 账号合并与权限判定由身份侧单独回执'
          }
        : {
            label:
              pending > 0 && failed > 0
                ? `部分完成（${failed} 步失败，${pending} 步未执行）`
                : pending > 0
                  ? `部分完成（${pending} 步未执行）`
                  : `部分完成（${failed} 步失败）`,
            tone: 'warning',
            detail: '失败的步骤保留回执，重新执行只补未完成的步骤，不重复已应用的副作用'
          },
    receipts
  };
}

export interface ClaimReadView {
  plan: ClaimPlanView;
  run: ClaimRunView | null;
}

export function describeClaimRead(read: AccountClaimReadResponseDto): ClaimReadView {
  // The read face carries receipts, not a run status. Mirror the executor's
  // own rule (a receipt is settled unless it failed) and only call the run
  // completed when every planned step has a settled receipt — otherwise a
  // successful re-read would render as "部分完成（0 步失败）".
  const settled = new Set(
    read.receipts.filter((receipt) => receipt.status !== 'failed').map((receipt) => receipt.stepId)
  );
  const completed = read.plan.steps.every((step) => settled.has(step.stepId));
  return {
    plan: describeClaimPlan(read.plan),
    run:
      read.receipts.length === 0
        ? null
        : describeClaimRun(
            {
              planId: read.plan.planId,
              status: completed ? 'completed' : 'partial',
              receipts: read.receipts
            },
            read.plan.steps
          )
  };
}

/* -------------------------------------------------------------------------- */
/* Hooks                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Reads a stored plan and its receipts. A plan exists only after an execute
 * persisted it (or another writer created it); a 404 is the honest "no such
 * plan", rendered as an error rather than an empty plan.
 */
export function useAccountClaim(planId: string | null, enabled = true) {
  return useQuery({
    queryKey: ['account-claim', planId],
    enabled: enabled && planId !== null && planId.length > 0,
    retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const raw = await apiRequest<unknown>(accountClaimPath(planId!), { signal });
      return describeClaimRead(parseClaimReadResponse(raw));
    }
  });
}

/** Computes a plan from facts the caller already holds. Never fabricates them. */
export function usePlanAccountClaim() {
  return useMutation({
    mutationFn: async (request: AccountClaimPlanRequestDto) => {
      const body = buildAccountClaimPlanRequest(request);
      const raw = await apiRequest<unknown>(ACCOUNT_CLAIM_PLAN_PATH, { method: 'POST', body });
      const parsed = parseClaimPlanResponse(raw);
      return parsed.status === 'refused'
        ? { status: 'refused' as const, refusal: describeClaimRefusal(parsed) }
        : { status: 'planned' as const, plan: describeClaimPlan(parsed.plan) };
    }
  });
}

/**
 * Executes a stored plan shape plus the human survivor decision. The plan
 * object itself is the request body, but only as an ECHO of what `/plan`
 * returned: the route re-reads the durable plan by `planId` and checks the
 * digest, so re-driving the same echo forward-completes instead of repeating
 * side effects.
 */
export function useExecuteAccountClaim() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { plan: AccountClaimPlanDto; claimControl: ClaimControlDto }) => {
      const body = buildAccountClaimExecuteRequest(input);
      const raw = await apiRequest<unknown>(ACCOUNT_CLAIM_EXECUTE_PATH, {
        method: 'POST',
        body
      });
      return describeClaimRun(parseClaimRunResponse(raw), input.plan.steps);
    },
    onSuccess: async (run) => {
      await client.invalidateQueries({ queryKey: ['account-claim', run.planId] });
    }
  });
}
