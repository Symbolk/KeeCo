/**
 * Cross-entry connection display (A05, design B / 05a).
 *
 * These helpers turn structural connection facts into one display line. They
 * are intentionally display-only: they never decide authorization, never mint
 * ids and never see credentials, tokens or host paths. The wire DTOs are
 * A01's frozen contracts (`@keeco/contracts` §9.7, `connection-view.ts`); the
 * enum types below are aliases of those contracts so the renderer cannot
 * drift from the frozen wire shape. There is still no producer route for
 * `ConnectionSummary` (see `.local/edge-cloud-agents/A05.md`).
 *
 * Wording rules from the delivery design: no "default login" status, no
 * registration prompt, no space switching — a local account-free default is
 * the normal state.
 */

import type {
  ConnectionPeerKind,
  ConnectionSummary,
  ExecutionEntry,
  TakeoverState
} from '@keeco/contracts';

export type EntryKind = ExecutionEntry;
export type PeerKind = ConnectionPeerKind;
export type ConnectionDirection = 'inbound' | 'outbound';
export type ConnectionStatus = ConnectionSummary['status'];

export interface ConnectionView {
  direction: ConnectionDirection;
  peerKind: PeerKind;
  peerLabel: string;
  status: ConnectionStatus;
  /** Purpose names come verbatim from the frozen contracts; never invented here. */
  scopes: readonly string[];
  providerScoped?: boolean;
  credentialGeneration: number;
  lastSeenAt: string | null;
  expiresAt: string | null;
}

export type ViewTone = 'ready' | 'pending' | 'warning' | 'offline';

/**
 * Field-for-field conversion of the frozen wire DTO into the display input.
 * Nothing is inferred: the `id` is dropped because rows are keyed by the
 * caller, and every shown value comes from the server's own authority rows.
 */
export type ConnectionDisplayFacts = Omit<ConnectionSummary, 'establishedAt' | 'lastSeenAt'> & {
  providerScoped?: boolean;
  establishedAt?: string;
  lastSeenAt: string | null;
};
export function connectionViewFromWire(summary: ConnectionDisplayFacts): ConnectionView {
  return {
    direction: summary.direction,
    peerKind: summary.peer.kind,
    peerLabel: summary.peer.label,
    status: summary.status,
    scopes: summary.scopes,
    ...(summary.providerScoped && { providerScoped: true }),
    credentialGeneration: summary.credentialGeneration,
    lastSeenAt: summary.lastSeenAt,
    expiresAt: summary.expiresAt
  };
}

export interface ViewSummary {
  label: string;
  tone: ViewTone;
  detail: string;
}

const PEER_LABEL: Record<PeerKind, string> = {
  desktop: '桌面',
  web: '浏览器',
  cloud: '云端',
  mobile: '手机',
  device: '受限设备',
  service: '外部服务'
};

export function peerKindLabel(kind: PeerKind): string {
  return PEER_LABEL[kind];
}

const DIRECTION_LABEL: Record<ConnectionDirection, string> = {
  inbound: '对方发起',
  outbound: '本机发起'
};

export function connectionSummary(view: ConnectionView): ViewSummary {
  const peer = `${PEER_LABEL[view.peerKind]}「${view.peerLabel}」`;
  // The server reports 0 when every credential generation was retired; that is
  // a fact to show, not "credential #0".
  const credential =
    view.credentialGeneration <= 0 ? '已无有效凭据' : `凭据第 ${view.credentialGeneration} 代`;
  const detail =
    view.peerKind === 'service'
      ? `${view.providerScoped ? '按服务账号的授权范围访问' : '已连接的服务账号 · 可用操作 ' + view.scopes.length + ' 项'}${view.expiresAt ? ` · 到期 ${view.expiresAt}` : ''}`
      : `${DIRECTION_LABEL[view.direction]} · 授权用途 ${view.scopes.length} 项 · ${credential}${
          view.expiresAt === null ? '' : ` · 到期 ${view.expiresAt}`
        }`;
  switch (view.status) {
    case 'pending':
      return { label: `等待确认 · ${peer}`, tone: 'pending', detail };
    case 'degraded':
      return { label: `连接不稳定 · ${peer}`, tone: 'warning', detail };
    case 'revoked':
      return {
        label: `已撤销 · ${peer}`,
        tone: 'offline',
        detail: `${detail} · 需要重新授权才能恢复`
      };
    case 'expired':
      return { label: `已过期 · ${peer}`, tone: 'offline', detail };
    case 'active':
      if (view.scopes.length === 0 && !view.providerScoped) {
        return {
          label: `已连接，未授权用途 · ${peer}`,
          tone: 'warning',
          detail: `${detail} · 只能查看连接状态，不能访问内容或执行任务`
        };
      }
      return { label: `已连接 · ${peer}`, tone: 'ready', detail };
    default:
      return { label: `连接状态未知 · ${peer}`, tone: 'warning', detail };
  }
}

export type IdentityClaimState = 'unclaimed' | 'claiming' | 'claimed' | 'declined';

/** The frozen claim facts, as served by a successful read. */
export interface IdentityClaimFacts {
  kind: 'facts';
  state: IdentityClaimState;
  /** Whether an external identity is currently claimable at all. */
  claimable: boolean;
  blockers: readonly string[];
}

/**
 * The host could not derive the claim view (typed 503
 * `account_claim_state_unavailable`). This is its own shape, never a claim
 * state: rendering it as `unclaimed` would tell the user they have no external
 * identity when the host simply cannot say.
 */
export interface IdentityClaimUnavailable {
  kind: 'unavailable';
  code: string;
}

export type IdentityClaimView = IdentityClaimFacts | IdentityClaimUnavailable;

/**
 * One line for the identity claim row. External sign-in, data claim and upload
 * are separately authorized; none of them is required to use the local
 * default.
 */
export function identityClaimSummary(view: IdentityClaimView): ViewSummary {
  if (view.kind === 'unavailable') {
    return {
      label: '身份关联状态暂不可用',
      tone: 'warning',
      detail: `宿主暂时无法给出关联状态（${view.code}）；本机使用不受影响`
    };
  }
  const blocked =
    view.claimable || view.blockers.length === 0
      ? ''
      : ` · 暂不可关联：${view.blockers.join('；')}`;
  switch (view.state) {
    case 'claiming':
      return {
        label: '正在关联外部身份',
        tone: 'pending',
        detail: `完成后上传与数据认领仍需分别授权${blocked}`
      };
    case 'claimed':
      return {
        label: '已关联外部身份',
        tone: 'ready',
        detail: `本机数据仍归本机所有；上传与数据认领分别授权${blocked}`
      };
    case 'declined':
      return {
        label: '本机使用（未关联外部身份）',
        tone: 'ready',
        detail: `已拒绝关联，不影响本机使用${blocked}`
      };
    case 'unclaimed':
      return {
        label: '本机使用 · 未关联外部身份',
        tone: 'ready',
        detail: `无需注册或登录；需要时再单独授权外部身份${blocked}`
      };
    default:
      return { label: '身份状态未知', tone: 'warning', detail: blocked };
  }
}

export type TakeoverReason = TakeoverState['reason'];

export interface TakeoverView {
  ownerEntry: EntryKind;
  /** Entries requesting or eligible to take over; empty when none. */
  candidates: readonly EntryKind[];
  reason: TakeoverReason;
  since: string;
}

/**
 * Takeover is a request, not a grant: a manual request shows as pending until
 * the target acknowledges, and a failover shows as unconfirmed until a receipt
 * arrives. The helper never reports "taken over" on its own.
 */
export function takeoverSummary(view: TakeoverView): ViewSummary {
  if (view.candidates.length === 0) {
    return {
      label: `由${PEER_LABEL[view.ownerEntry]}执行`,
      tone: 'ready',
      detail: `${view.since} 起 · 未收到接管请求`
    };
  }
  const candidates = view.candidates.map((entry) => PEER_LABEL[entry]).join('、');
  if (view.reason === 'manual') {
    return {
      label: `接管请求：${candidates}`,
      tone: 'pending',
      detail: `${view.since} 起 · 尚未生效，需目标接单并回执`
    };
  }
  return {
    label: `可能已由${candidates}接管`,
    tone: 'warning',
    detail: `${view.since} 起 · 故障转移尚未确认，等待回执`
  };
}

export interface ExecutionLocationView {
  entry: EntryKind;
  deviceLabel?: string;
  reportedAt: string;
  stale: boolean;
}

/** Where a run executes; presentation only, never a scheduling input. */
export function executionLocationLabel(view: ExecutionLocationView): ViewSummary {
  const where =
    view.deviceLabel === undefined
      ? PEER_LABEL[view.entry]
      : `${PEER_LABEL[view.entry]}（${view.deviceLabel}）`;
  return {
    label: `在${where}执行${view.stale ? '（信息可能已过期）' : ''}`,
    tone: view.stale ? 'warning' : 'ready',
    detail: `上报于 ${view.reportedAt}`
  };
}
