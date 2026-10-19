/**
 * Cross-entry sync status wiring (A05, design C / 05b–05c read side).
 *
 * This is the first *real* consumer of the frozen sync status view: it calls
 * `POST /api/v1/sync/status-view` (interfaces.md §9.2, DTO
 * `syncStatusViewResponseSchema`) and maps the durable, server-owned facts to
 * the display helpers in `syncView.ts`. It reads; it never commits a cursor,
 * settles an intent, resolves a conflict or re-binds authority.
 *
 * Honesty rules that come from the frozen viewer:
 * - queues and pending intents are TENANT-WIDE facts (the durable store is
 *   keyed by tenant), so the summary must never claim "this account's private
 *   pending list";
 * - `superseded` intents are queued under an older authorization generation —
 *   they are replayed under the new one, not silently dropped;
 * - tombstones are deletion markers kept for retention, never "free to
 *   recreate";
 * - a response that does not match the frozen schema is not rendered at all
 *   (no guessed numbers).
 *
 * The request declares `protocolVersion` explicitly (§9.9): a mixed-version
 * deployment can then see the client's version instead of mistaking it for a
 * v1-absent caller.
 */

import { useQuery } from '@tanstack/react-query';
import {
  SYNC_TRANSPORT_PROTOCOL_VERSION,
  syncStatusViewResponseSchema,
  type SyncResourceKindDto,
  type SyncStatusViewResponseDto
} from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import type { ViewSummary } from './connectionView';
import { pendingWriteSummary, type PendingWriteView } from './syncView';

/** The authenticated local/cloud actor, exactly as `/api/v1/me` reports it. */
export interface SyncStatusIdentity {
  tenantId?: string | undefined;
  userId?: string | undefined;
}

export const SYNC_STATUS_PATH = '/api/v1/sync/status-view';

/**
 * One representative collection scope. The status view reads checkpoints
 * under the caller's scope binding, and reports tenant-wide queue facts; with
 * no checkpoint ids supplied it answers queue counts and the bounded intent
 * list without touching any per-resource cursor.
 */
export function buildSyncStatusRequest(
  identity: Required<SyncStatusIdentity>,
  limit = 50
): Record<string, unknown> {
  return {
    protocolVersion: SYNC_TRANSPORT_PROTOCOL_VERSION,
    scope: {
      tenantId: identity.tenantId,
      principal: { type: 'user', id: identity.userId },
      resourceKind: 'session',
      resourceId: ''
    },
    checkpoints: [],
    limit
  };
}

/** Strict boundary: a drifted payload is an error, never partially rendered. */
export function parseSyncStatusView(value: unknown): SyncStatusViewResponseDto {
  const parsed = syncStatusViewResponseSchema.safeParse(value);
  if (!parsed.success) throw new Error('sync_status_view_invalid');
  return parsed.data;
}

const KIND_LABEL: Record<SyncResourceKindDto, string> = {
  session: '会话',
  artifact: '附件',
  document: '文档',
  'model-config': '模型配置',
  memory: '记忆'
};

export interface SyncStatusDisplay {
  /** One line for the header; tone follows the queue, not the network. */
  summary: ViewSummary;
  /** Bounded intent rows as served (already tenant-wide; see honesty rules). */
  pending: readonly PendingWriteView[];
  /** The same rows through the shared display wording (first few only). */
  detailLines: readonly ViewSummary[];
  /** Server-reported total, which may exceed the rendered rows. */
  pendingTotal: number;
  superseded: number;
  tombstones: number;
  generatedAt: string;
}

export function describeSyncStatus(dto: SyncStatusViewResponseDto): SyncStatusDisplay {
  const pending = dto.pendingIntents.map((intent) => ({
    resourceLabel: `${KIND_LABEL[intent.resourceKind]} · ${intent.resourceId}`,
    state: 'queued' as const,
    updatedAt: intent.createdAt
  }));
  const superseded = dto.pendingIntents.filter((intent) => intent.superseded).length;
  const pendingTotal = dto.queues.pendingIntents;
  const tombstones = dto.queues.tombstones;
  // `queues.pendingIntents` is the tenant-wide open-intent count, while the
  // `pendingIntents` rows are only those named by the request's checkpoints.
  // With no rows the header must not claim to show "the first 0 items" (and
  // must not claim a superseded count it cannot see).
  const shown =
    pending.length === 0
      ? pendingTotal === 0
        ? ''
        : ' · 逐项明细按会话查询'
      : pending.length < pendingTotal
        ? `，仅显示前 ${pending.length} 项`
        : '';

  const summary: ViewSummary =
    pendingTotal === 0
      ? {
          label: '同步已跟上',
          tone: 'ready',
          detail: `没有待提交改动 · 墓碑 ${tombstones} 条`
        }
      : superseded > 0
        ? {
            label: `同步 ${pendingTotal} 项待提交（${superseded} 项旧授权）`,
            tone: 'warning',
            detail: `按顺序提交，遇到失败即停${shown} · 旧授权下的改动按新授权重放，不会静默丢弃 · 队列按租户统计 · 墓碑 ${tombstones} 条`
          }
        : {
            label: `同步 ${pendingTotal} 项待提交`,
            tone: 'pending',
            detail: `按原顺序提交，遇到失败即停${shown} · 队列按租户统计 · 墓碑 ${tombstones} 条`
          };

  return {
    summary,
    pending,
    detailLines: pending.slice(0, 3).map((view) => pendingWriteSummary(view)),
    pendingTotal,
    superseded,
    tombstones,
    generatedAt: dto.generatedAt
  };
}

/**
 * Reads the queue view for the signed-in actor. Disabled until both ids are
 * known; a missing sync surface (cloud node without a sync runtime) answers
 * 404 and the caller simply renders nothing.
 */
export function useSyncStatusView(identity: SyncStatusIdentity, enabled: boolean) {
  const tenantId = identity.tenantId;
  const userId = identity.userId;
  const ready = enabled && Boolean(tenantId) && Boolean(userId);
  return useQuery({
    queryKey: ['sync-status-view', tenantId, userId],
    enabled: ready,
    retry: false,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const raw = await apiRequest<unknown>(SYNC_STATUS_PATH, {
        method: 'POST',
        body: buildSyncStatusRequest({ tenantId: tenantId!, userId: userId! }),
        signal
      });
      return describeSyncStatus(parseSyncStatusView(raw));
    }
  });
}
