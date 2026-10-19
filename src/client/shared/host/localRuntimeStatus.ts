/**
 * Local runtime capability projection wiring (A05, design T12 / U04).
 *
 * `GET /api/v1/system/local-runtime` is the personal-local server's own
 * capability projection (contracts `localRuntimeStatusSchema`). This module is
 * the first product consumer: it renders the *server's* honest availability —
 * `unavailable` is a missing dependency or unimplemented slice, `locked` is
 * present-but-withheld, `unsupported` is out of scope for this host. It never
 * upgrades one state into another and never invents a reason: an unknown code
 * is shown as the code.
 *
 * The route exists only on the personal-local app (the PostgreSQL ingress
 * answers 404). A refused or drifted response renders nothing at all; the
 * header must never imply a local host that is not there.
 *
 * S23 (A01 composition owns the sweep; this module owns its presentation):
 * the optional `maintenance` block carries measured facts, and every one of
 * them is rendered as measured. `lastRecoveryPointAt: null` is the honest
 * "no verified recovery point" — never 0, never the epoch, never "just
 * backed up". The point is the snapshot file's own mtime (already computed by
 * the server), `diskScope` is the literal same-disk (no offsite is implied),
 * staleness is the server's threshold applied to that same fact, and
 * `lastError` is shown verbatim. An `available` maintenance capability only
 * means the driver is running and its last pass did not fail; it does not
 * promise a recovery point exists, so the facts are always rendered too.
 */

import { useQuery } from '@tanstack/react-query';
import {
  localRuntimeStatusSchema,
  type LocalCapabilityDomain,
  type LocalCapabilityState,
  type LocalMaintenanceStatus,
  type LocalRuntimeStatus
} from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api';
import type { ViewSummary } from './connectionView';

export const LOCAL_RUNTIME_PATH = '/api/v1/system/local-runtime';

const DOMAIN_LABEL: Record<LocalCapabilityDomain, string> = {
  identity: '身份',
  sessions: '会话',
  artifacts: '附件',
  models: '模型',
  secrets: '密钥',
  execution: '执行',
  approvals: '审批',
  composition: '组合发布',
  connectivity: '云端连接',
  maintenance: '备份维护'
};

const STATE_LABEL: Record<LocalCapabilityState, string> = {
  available: '可用',
  unavailable: '暂不可用',
  locked: '已锁定',
  unsupported: '本机不支持'
};

/**
 * Display text for the stable reason codes the personal-local entry emits.
 * This is presentation only: the server remains the authority, and an unknown
 * code is rendered verbatim rather than guessed into one of these.
 */
const REASON_TEXT: Record<string, string> = {
  'a2-slice-routes': '本地模型接入属于后续切片，当前不可用',
  // A01 2026-10-18: the secrets row is `available` when the host-control
  // channel resolved a master key at boot; this code is the honest
  // unavailable state when the backend was started without that channel.
  // `host-key-provider-pending` is retired and must not be resurrected.
  'host-control-not-configured': '宿主密钥通道未配置，密钥与凭据能力不可用',
  execution_service_conflict: '执行服务冲突，提交入口未开放',
  'execution-pending': '执行属于后续切片，当前不可用',
  'a2-publication-binding': '组合发布绑定属于后续切片',
  'cloud-pairing-pending': '尚未与云端配对',
  'backup-sweep-pending': '备份任务尚未建立，当前没有恢复点',
  // The sweep kept its previous points; the failure itself is `lastError`.
  'backup-sweep-failed': '上次备份任务未完成，未产生新的恢复点'
};

/** Strict boundary: a drifted payload is an error, never partially rendered. */
export function parseLocalRuntimeStatus(value: unknown): LocalRuntimeStatus {
  const parsed = localRuntimeStatusSchema.safeParse(value);
  if (!parsed.success) throw new Error('local_runtime_status_invalid');
  return parsed.data;
}

export interface CapabilityLimitation {
  domain: LocalCapabilityDomain;
  state: LocalCapabilityState;
  /** The server's reason code, verbatim; null when it supplied none. */
  reason: string | null;
  /** One line for a tooltip: domain + state + reason (mapped or raw code). */
  text: string;
}

/**
 * The maintenance block rendered as facts, not promises (S23). Every field
 * maps 1:1 to `LocalMaintenanceStatus`; nothing here infers a recovery point,
 * an offsite copy, or a "recent backup" that the server did not measure.
 */
export interface MaintenanceDisplay {
  /** The literal same-disk scope; never rendered as offsite/cloud. */
  diskScopeText: '同盘';
  /** Snapshot file mtime in epoch ms; null = no verified recovery point. */
  lastRecoveryPointAt: number | null;
  /** Local calendar time of the point, or the explicit no-point text. */
  lastRecoveryPointText: string;
  recoveryPoints: number;
  /** `now - lastRecoveryPointAt > staleAfterMs`; false when no point exists. */
  stale: boolean;
  /** Stale wording; null when not stale or when there is no point to age. */
  staleText: string | null;
  /** Last pass failure, verbatim; null when the last pass was good. */
  lastError: string | null;
  nextSweepAt: number | null;
  nextSweepText: string;
  intervalText: string;
  retentionText: string;
  /** One tooltip line carrying every fact above. */
  detail: string;
}

export interface LocalRuntimeDisplay {
  /** One header line; tone follows capability states, never the network. */
  summary: ViewSummary;
  /** Every non-available domain, in server order. */
  limitations: readonly CapabilityLimitation[];
  /** Present only when the server reported maintenance facts. */
  maintenance: MaintenanceDisplay | null;
  stage: LocalRuntimeStatus['stage'];
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local calendar time in the viewer's own timezone; minute precision. */
function formatLocalTime(ms: number): string {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(
    date.getHours()
  )}:${pad2(date.getMinutes())}`;
}

/** Whole-day/hour/minute wording; anything else stays in milliseconds. */
function formatDuration(ms: number): string {
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (ms % day === 0) return `${ms / day} 天`;
  if (ms % hour === 0) return `${ms / hour} 小时`;
  if (ms % minute === 0) return `${ms / minute} 分钟`;
  return `${ms} 毫秒`;
}

function describeMaintenance(maintenance: LocalMaintenanceStatus, now: number): MaintenanceDisplay {
  const stale =
    maintenance.lastRecoveryPointAt !== null &&
    now - maintenance.lastRecoveryPointAt > maintenance.staleAfterMs;
  const lastRecoveryPointText =
    maintenance.lastRecoveryPointAt === null
      ? '无可用恢复点'
      : formatLocalTime(maintenance.lastRecoveryPointAt);
  const staleText = stale ? `超过 ${formatDuration(maintenance.staleAfterMs)}未备份` : null;
  const nextSweepText =
    maintenance.nextSweepAt === null ? '未安排' : formatLocalTime(maintenance.nextSweepAt);
  const intervalText = `每 ${formatDuration(maintenance.intervalMs)}`;
  const retentionText = `保留 ${maintenance.retention.maxSnapshots} 份 / ${formatDuration(
    maintenance.retention.maxAgeMs
  )}`;
  const parts = [
    '备份维护：同盘',
    `恢复点 ${maintenance.recoveryPoints} 个`,
    `最近恢复点 ${lastRecoveryPointText}${staleText === null ? '' : `（${staleText}）`}`,
    retentionText,
    `下次扫描 ${nextSweepText}`
  ];
  if (maintenance.lastError !== null) parts.push(`最近错误：${maintenance.lastError}`);
  return {
    diskScopeText: '同盘',
    lastRecoveryPointAt: maintenance.lastRecoveryPointAt,
    lastRecoveryPointText,
    recoveryPoints: maintenance.recoveryPoints,
    stale,
    staleText,
    lastError: maintenance.lastError,
    nextSweepAt: maintenance.nextSweepAt,
    nextSweepText,
    intervalText,
    retentionText,
    detail: parts.join(' · ')
  };
}

export function describeLocalRuntime(
  status: LocalRuntimeStatus,
  now: number = Date.now()
): LocalRuntimeDisplay {
  const maintenance =
    status.maintenance === undefined ? null : describeMaintenance(status.maintenance, now);
  const lastError = status.maintenance?.lastError ?? null;
  const limitations: CapabilityLimitation[] = status.capabilities
    .filter((capability) => capability.state !== 'available')
    .map((capability) => {
      const state = STATE_LABEL[capability.state];
      const reason = capability.reason ?? null;
      const reasonText = reason === null ? '' : (REASON_TEXT[reason] ?? `原因代码：${reason}`);
      // The failure code is a separate fact from the capability reason; when
      // the maintenance driver reports one, it is shown verbatim beside it.
      const errorSuffix =
        capability.domain === 'maintenance' && lastError !== null ? `；最近错误：${lastError}` : '';
      return {
        domain: capability.domain,
        state: capability.state,
        reason,
        text: `${DOMAIN_LABEL[capability.domain]}：${state}${
          reasonText === '' ? '' : `（${reasonText}）`
        }${errorSuffix}`
      };
    });

  const stale = maintenance?.stale === true;
  const baseDetail =
    limitations.length === 0
      ? '本地各领域均可用'
      : limitations.map((limitation) => limitation.text).join(' · ');
  const detail = maintenance === null ? baseDetail : `${baseDetail} · ${maintenance.detail}`;

  const summary: ViewSummary =
    limitations.length === 0
      ? {
          // A stale recovery point is a real warning even while every
          // capability is available; the label says so to screen readers too.
          label: stale ? '本地能力可用（备份过期）' : '本地能力可用',
          tone: stale ? 'warning' : 'ready',
          detail
        }
      : {
          label: `本地能力受限 ${limitations.length} 项`,
          tone: 'warning',
          detail
        };

  return { summary, limitations, maintenance, stage: status.stage };
}

/**
 * Reads the local capability projection. Disabled until the caller says the
 * session is usable; a missing surface (cloud node) answers 404 and simply
 * renders nothing.
 */
export function useLocalRuntimeStatus(enabled: boolean) {
  return useQuery({
    queryKey: ['local-runtime-status'],
    enabled,
    retry: false,
    staleTime: 60_000,
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const raw = await apiGet<unknown>(LOCAL_RUNTIME_PATH, { signal });
      return describeLocalRuntime(parseLocalRuntimeStatus(raw));
    }
  });
}
