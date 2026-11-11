/**
 * Cross-entry connection view wiring (A05, design U01/U03 read side).
 *
 * The first *real* consumer of `GET /api/v1/connections` (interfaces.md §9.7,
 * DTO `connectionSummarySchema`): the route serves the identity domain's own
 * `listDevices` rows with the two fixed presentation fields (`direction` =
 * inbound, `scopes` = []) assigned by the route. This module only maps those
 * frozen facts onto the display helpers in `connectionView.ts` and
 * `sourceView.ts`; it never decides authorization, mutates a connection, or
 * invents a scope list the device credentials do not carry.
 *
 * Honesty rules:
 * - a payload that does not match the frozen schema is not rendered at all;
 * - a cloud node without the identity surface answers 404 — the caller renders
 *   nothing instead of claiming "no connections";
 * - `degraded` is a composition-layer freshness policy the identity authority
 *   never emits today; if it appears the row shows it, the helper does not
 *   upgrade it;
 * - an expired/revoked connection is that source's business only (U03): the
 *   banner names the affected sources and states the scope, never a global
 *   "signed out".
 */

import { useQuery } from '@tanstack/react-query';
import { connectionsListSchema, type ConnectionSummary } from '@keeco/contracts';
import { apiRequest } from '@keeco/shared/api/client';
import {
  connectionSummary,
  connectionViewFromWire,
  type ConnectionView,
  type ViewSummary
} from '@keeco/shared/host/connectionView';
import {
  sourceFailureSummary,
  type SourceFailureReason,
  type SourceFailureView
} from '@keeco/shared/host/sourceView';

export const CONNECTIONS_PATH = '/api/v1/connections';

/** Strict boundary: any drifted row rejects the whole payload. */
export function parseConnections(value: unknown): readonly ConnectionSummary[] {
  const result = connectionsListSchema.safeParse(value);
  if (!result.success) throw new Error('connections_view_invalid');
  return result.data.connections.map((connection) => ({
    id: connection.connectionId,
    direction: connection.kind === 'device' ? connection.device.direction : 'outbound',
    peer:
      connection.kind === 'device'
        ? connection.device.peer
        : { kind: 'service', label: connection.accountLabel },
    status: connection.status,
    scopes: connection.grantedOperations,
    credentialGeneration: connection.kind === 'device' ? connection.device.credentialGeneration : 0,
    establishedAt: connection.connectedAt,
    lastSeenAt:
      connection.kind === 'device' ? connection.device.lastSeenAt : connection.connectedAt,
    expiresAt: connection.expiresAt
  }));
}

export interface ConnectionRow {
  /** Stable row key for rendering; the route's own connection id. */
  id: string;
  view: ConnectionView;
  summary: ViewSummary;
  status: ConnectionSummary['status'];
}

/**
 * Failure reasons for the source banner. `pending` is a normal waiting state,
 * and `active` is healthy; only a revoked, expired or degraded connection is a
 * failure the banner may name.
 */
function failureReason(status: ConnectionSummary['status']): SourceFailureReason | null {
  switch (status) {
    case 'revoked':
      return 'revoked';
    case 'expired':
      return 'auth-expired';
    case 'degraded':
      return 'network';
    default:
      return null;
  }
}

export interface ConnectionsDisplay {
  /** One line for the header; tone follows the worst connection, not the network. */
  summary: ViewSummary;
  rows: readonly ConnectionRow[];
  /** Sources that need attention, exactly as the banner consumes them. */
  failures: readonly SourceFailureView[];
  /** Scoped banner for U03, or null when every connection is fine. */
  failureBanner: ViewSummary | null;
  activeCount: number;
  total: number;
}

export function describeConnections(summaries: readonly ConnectionSummary[]): ConnectionsDisplay {
  const rows: ConnectionRow[] = summaries.map((summary) => {
    const view = connectionViewFromWire(summary);
    return { id: summary.id, view, summary: connectionSummary(view), status: summary.status };
  });
  const activeCount = summaries.filter((row) => row.status === 'active').length;
  const total = summaries.length;
  const failures: SourceFailureView[] = rows.flatMap((row) => {
    const reason = failureReason(row.status);
    return reason === null
      ? []
      : [{ peerKind: row.view.peerKind, peerLabel: row.view.peerLabel, reason }];
  });
  // Every paired connection is a source of its own; a failing one is not
  // "from" the healthy ones, so the count states the scope of the impact.
  const failureBanner = sourceFailureSummary(failures, activeCount);

  const summary: ViewSummary =
    total === 0
      ? {
          label: '仅本机使用',
          tone: 'ready',
          detail: '未配对其他设备或云端来源；本机数据不依赖任何来源'
        }
      : failures.length > 0
        ? {
            label: `${failures.length} 个来源需要处理`,
            tone: 'warning',
            detail: `共 ${total} 个来源 · ${activeCount} 个可用 · 失败只影响对应来源`
          }
        : activeCount === 0
          ? {
              label: `${total} 个来源待确认`,
              tone: 'pending',
              detail: '没有来源处于可用状态；本机数据仍可用'
            }
          : activeCount < total
            ? {
                label: `${total} 个来源 · ${activeCount} 个可用`,
                tone: 'warning',
                detail: '其余来源尚未可用；本机数据仍可用'
              }
            : {
                label: `${activeCount} 个来源可用`,
                tone: 'ready',
                detail: `共 ${total} 个来源已连接`
              };

  return { summary, rows, failures, failureBanner, activeCount, total };
}

/**
 * Reads the connection view for the signed-in actor. Disabled until signed in;
 * a missing surface (cloud node without the identity route) answers 404 and
 * the caller renders nothing.
 */
export function useConnections(enabled: boolean) {
  return useQuery({
    queryKey: ['connections-view'],
    enabled,
    retry: false,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const raw = await apiRequest<unknown>(CONNECTIONS_PATH, { signal });
      return {
        ...describeConnections(parseConnections(raw)),
        connections: connectionsListSchema.parse(raw).connections
      };
    }
  });
}
