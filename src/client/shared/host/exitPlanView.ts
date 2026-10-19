/**
 * Cloud-exit plan view (A05, design C/05b + S14 rendering; contract A01).
 *
 * The plan is DESCRIPTIVE. Nothing in this module deletes, exports, seals or
 * approves anything: it renders the plan the CloudExitService computed from
 * its facts ports so an operator can review it before any exit step exists.
 * Four honesty rules:
 *
 * 1. `ready` only means "no blocker stands right now". It is never rendered
 *    as "exited" or "safe to delete" — the plan does not act.
 * 2. Blockers keep their own vocabulary. `running_work_unverified` is an
 *    EXPECTED, explainable block (an unreadable fact, A03 ruling), not a
 *    failure and not a zero: it renders as "无法核实", never "0 项".
 * 3. `uncovered` rides the RESPONSE (A01 ruling 2026-10-18): domains this wave
 *    does not enumerate (document/memory) are declared explicitly so a
 *    rendered plan is never misread as a complete inventory. They are shown
 *    as "显式未覆盖", not as an error.
 * 4. Totals, dispositions and reasons are shown verbatim from the plan; this
 *    module derives no count, size or authority. The client also never
 *    enumerates pending intents itself — `plan.unsynced` is server-derived and
 *    will shrink to the server-side list when A01 moves the facts ports in.
 * 5. `documentBoundary` (A03 S14) carries the document-domain count as three
 *    states: absent (older server, nothing claimed), `count: null` (the host
 *    read no projection — UNKNOWN, never 0) and a number (0 means "none in
 *    this tenant"). Unknown and positive counts constrain the deletion list;
 *    the detail text is the server's, shown verbatim and never re-derived.
 */

import { useQuery } from '@tanstack/react-query';
import {
  SYNC_TRANSPORT_PROTOCOL_VERSION,
  cloudExitPlanRequestSchema,
  cloudExitPlanResponseSchema,
  type CloudExitPlanRequestDto,
  type CloudExitPlanResponseDto,
  type ExitBlockerDto,
  type ExitBlockerKindDto,
  type ExitDispositionDto,
  type ExitDocumentBoundaryDto,
  type ExitResourcePlanDto,
  type ExitUncoveredDomainDto,
  type ExitUnsyncedWriteDto
} from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import type { ViewSummary } from './connectionView';

export const CLOUD_EXIT_PLAN_PATH = '/api/v1/sync/exit-plan';

/**
 * A response missing `uncovered` cannot prove which domains are enumerated, so
 * it is refused whole rather than rendered as a complete plan.
 */
export function parseExitPlanResponse(value: unknown): CloudExitPlanResponseDto {
  const parsed = cloudExitPlanResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('exit_plan_view_invalid');
  return parsed.data;
}

export function buildExitPlanRequest(tenantId: string): CloudExitPlanRequestDto {
  const parsed = cloudExitPlanRequestSchema.safeParse({
    protocolVersion: SYNC_TRANSPORT_PROTOCOL_VERSION,
    tenantId
  });
  if (!parsed.success) throw new Error('exit_plan_request_invalid');
  return parsed.data;
}

const DISPOSITION_LABEL: Record<ExitDispositionDto, string> = {
  export: '导出',
  'reference-only': '仅保留引用',
  'not-exported': '不导出'
};

const BLOCKER_LABEL: Record<ExitBlockerKindDto, string> = {
  unsynced_writes: '未同步写入未结',
  handoff_incomplete: '权威移交未完成',
  handoff_not_started: '权威移交未开始',
  running_work: '仍有运行中工作',
  // An unreadable fact is a typed, expected block — not a failure and not 0.
  running_work_unverified: '运行中工作无法核实（阻断，不按 0 处理）'
};

const UNCOVERED_LABEL: Record<ExitUncoveredDomainDto['domain'], string> = {
  document: '文档域（本轮不枚举）',
  memory: '记忆域（本轮不枚举）'
};

export interface ExitBlockerView {
  kind: ExitBlockerKindDto;
  label: string;
  /** Scope line: one resource, or the tenant-wide marker. */
  scope: string;
  detail: string;
}

export interface ExitResourceView {
  resourceKind: string;
  resourceId: string;
  disposition: ExitDispositionDto;
  label: string;
  requiresHandoff: boolean;
  sizeBytes: number | null;
  reason: string;
}

export interface ExitDeletionView {
  resourceKind: string;
  resourceId: string;
  action: 'delete-after-handoff' | 'retain-server-copy';
  label: string;
  reason: string | null;
}

export interface ExitUnsyncedView {
  requestKey: string;
  resourceId: string;
  operation: 'upsert' | 'delete';
  label: string;
}

export interface ExitDocumentBoundaryView {
  /** This wave never enumerates documents (composite key, no local receiver). */
  enumerated: false;
  authority: 'cloud';
  /** `null` = the host returned no projection: unknown, never zero. */
  count: number | null;
  label: string;
  /** The server's boundary text, shown verbatim. */
  detail: string;
  /** True when the plan must not be read as a complete deletion inventory. */
  constrainsDeletion: boolean;
}

export interface ExitPlanView {
  planId: string;
  generatedAt: string;
  ready: boolean;
  summary: ViewSummary;
  blockers: readonly ExitBlockerView[];
  resources: readonly ExitResourceView[];
  deletion: readonly ExitDeletionView[];
  unsynced: readonly ExitUnsyncedView[];
  totals: {
    export: number;
    referenceOnly: number;
    notExported: number;
    bytes: number;
  };
  uncovered: readonly { domain: ExitUncoveredDomainDto['domain']; label: string }[];
  /** `null` when the server did not send the field (older host). */
  documentBoundary: ExitDocumentBoundaryView | null;
}

function documentBoundaryView(boundary: ExitDocumentBoundaryDto): ExitDocumentBoundaryView {
  const count = boundary.count;
  const label =
    count === null
      ? '文档域云端数量未知（不得当作 0）'
      : count === 0
        ? '文档域云端 0 篇'
        : `文档域云端存在 ${count} 篇（不进入删除清单）`;
  return {
    enumerated: boundary.enumerated,
    authority: boundary.authority,
    count,
    label,
    detail: boundary.detail,
    // Unknown can hide documents; a positive count proves there are some. Only
    // an explicit 0 lifts the constraint.
    constrainsDeletion: count === null || count > 0
  };
}

function blockerView(blocker: ExitBlockerDto): ExitBlockerView {
  return {
    kind: blocker.kind,
    label: BLOCKER_LABEL[blocker.kind],
    scope:
      blocker.resourceKind === null || blocker.resourceId === null
        ? '整个租户'
        : `${blocker.resourceKind} · ${blocker.resourceId}`,
    detail: blocker.detail
  };
}

function resourceView(resource: ExitResourcePlanDto): ExitResourceView {
  return {
    resourceKind: resource.resourceKind,
    resourceId: resource.resourceId,
    disposition: resource.disposition,
    label: `${DISPOSITION_LABEL[resource.disposition]} · ${resource.resourceKind}`,
    requiresHandoff: resource.requiresHandoff,
    sizeBytes: resource.sizeBytes,
    reason: resource.reason
  };
}

function unsyncedView(write: ExitUnsyncedWriteDto): ExitUnsyncedView {
  return {
    requestKey: write.requestKey,
    resourceId: write.resourceId,
    operation: write.operation,
    label: `未同步 · 需先结算 · ${write.operation === 'delete' ? '删除' : '写入'} ${write.resourceId}`
  };
}

function planSummary(response: CloudExitPlanResponseDto): ViewSummary {
  const { plan, uncovered } = response;
  const blockerLine =
    plan.blockers.length === 0
      ? '没有阻断项'
      : `${plan.blockers.length} 个阻断项：${plan.blockers
          .map((blocker) => BLOCKER_LABEL[blocker.kind])
          .join('、')}`;
  const uncoveredLine =
    uncovered.length === 0
      ? ''
      : ` · 显式未覆盖：${uncovered.map((entry) => UNCOVERED_LABEL[entry.domain]).join('、')}（不可当作完整清单）`;
  const boundaryLine =
    response.documentBoundary === undefined
      ? ''
      : ` · ${documentBoundaryView(response.documentBoundary).label}`;
  return {
    label: plan.ready ? '退出计划无阻断项' : '退出计划被阻断',
    tone: plan.ready ? 'ready' : 'warning',
    detail: `${blockerLine}${uncoveredLine}${boundaryLine} · 计划仅描述，不执行导出/删除/封存`
  };
}

export function describeExitPlan(response: CloudExitPlanResponseDto): ExitPlanView {
  const { plan } = response;
  return {
    planId: plan.planId,
    generatedAt: plan.generatedAt,
    ready: plan.ready,
    summary: planSummary(response),
    blockers: plan.blockers.map(blockerView),
    resources: plan.resources.map(resourceView),
    deletion: plan.deletion.map((entry) => ({
      resourceKind: entry.resourceKind,
      resourceId: entry.resourceId,
      action: entry.action,
      label:
        entry.action === 'delete-after-handoff'
          ? '移交完成后删除云端副本（尚未执行）'
          : '保留云端副本',
      reason: entry.action === 'retain-server-copy' ? entry.reason : null
    })),
    unsynced: plan.unsynced.map(unsyncedView),
    totals: plan.totals,
    uncovered: response.uncovered.map((entry) => ({
      domain: entry.domain,
      label: UNCOVERED_LABEL[entry.domain]
    })),
    documentBoundary:
      response.documentBoundary === undefined
        ? null
        : documentBoundaryView(response.documentBoundary)
  };
}

/**
 * Computes a plan for the authenticated tenant. The backend requires
 * `tenantId` to equal the caller's tenant; a mismatch is refused server-side,
 * so the caller must pass the tenant `/api/v1/me` reported for this session —
 * never the personal context id or an inferred one.
 *
 * Disabled until a tenant is known: an empty tenant would be refused, and a
 * guessed one could answer for the wrong scope.
 */
export function useExitPlan(tenantId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ['cloud-exit-plan', tenantId ?? ''],
    enabled: enabled && typeof tenantId === 'string' && tenantId.length > 0,
    retry: false,
    staleTime: 30_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const raw = await apiRequest<unknown>(CLOUD_EXIT_PLAN_PATH, {
        method: 'POST',
        signal,
        body: buildExitPlanRequest(tenantId as string)
      });
      return describeExitPlan(parseExitPlanResponse(raw));
    }
  });
}

export interface ExitPlanFailure {
  code: string;
  title: string;
  description: string;
}

/**
 * Classifies a failed plan read instead of showing a raw transport message.
 * A missing route is a deployment fact, not a user error — the section says so
 * rather than rendering an empty plan.
 */
export function describeExitPlanFailure(error: unknown): ExitPlanFailure {
  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status: unknown }).status)
      : 0;
  const body =
    typeof error === 'object' && error !== null && 'body' in error
      ? (error as { body: unknown }).body
      : null;
  const serverCode =
    typeof body === 'object' && body !== null && 'error' in body
      ? String((body as { error: { code?: unknown } }).error?.code ?? '')
      : '';
  if (status === 404) {
    return {
      code: 'exit_plan_route_absent',
      title: '此部署未提供退出计划',
      description: '当前后端组合没有挂载退出计划路由，不能读取或推断计划内容。'
    };
  }
  if (status === 403 || serverCode === 'sync_scope_mismatch') {
    return {
      code: 'sync_scope_mismatch',
      title: '当前登录会话的租户与请求不一致',
      description: '退出计划只对调用者自己的租户生成；请重新登录后再试。'
    };
  }
  if (status === 503 || serverCode === 'exit_facts_unreadable') {
    return {
      code: 'exit_facts_unreadable',
      title: '退出事实暂时无法读取',
      description: '计划不会用不完整的事实生成；请稍后重试。'
    };
  }
  if (error instanceof Error && error.message === 'exit_plan_view_invalid') {
    return {
      code: 'exit_plan_view_invalid',
      title: '退出计划响应不符合契约',
      description: '缺少未覆盖域声明或字段漂移，整份响应已拒收，不按空计划渲染。'
    };
  }
  return {
    code: 'exit_plan_unavailable',
    title: '退出计划暂时无法读取',
    description: error instanceof Error ? error.message : '没有返回可识别的错误'
  };
}
