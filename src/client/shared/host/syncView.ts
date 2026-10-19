/**
 * Offline pending / conflict / authority handoff display (A05, design C / 05b–05c).
 *
 * Display-only helpers for the cross-entry sync states. They never retry,
 * merge or resolve anything: resolution stays with the resource owner and the
 * frozen synchronization contracts (A03/A01). A failed handoff must remain
 * recoverable and must never be presented as "synced".
 */

import { peerKindLabel, type EntryKind, type ViewSummary } from './connectionView';

export type PendingState = 'queued' | 'syncing' | 'conflict' | 'rejected' | 'authority-moved';

export interface PendingWriteView {
  resourceLabel: string;
  state: PendingState;
  updatedAt: string;
  conflictCount?: number;
}

export function pendingWriteSummary(view: PendingWriteView): ViewSummary {
  const resource = view.resourceLabel;
  switch (view.state) {
    case 'queued':
      return {
        label: `待上传 · ${resource}`,
        tone: 'pending',
        detail: `本地修改已保存，联网后按授权与冲突规则提交 · ${view.updatedAt}`
      };
    case 'syncing':
      return {
        label: `同步中 · ${resource}`,
        tone: 'pending',
        detail: `正在提交本地修改 · ${view.updatedAt}`
      };
    case 'conflict':
      return {
        label: `冲突待处理 · ${resource}`,
        tone: 'warning',
        detail: `${view.conflictCount ?? 1} 处冲突；本地副本未被覆盖，需选择保留方式`
      };
    case 'rejected':
      return {
        label: `提交被拒绝 · ${resource}`,
        tone: 'warning',
        detail: `本地修改保留，未写入远端 · ${view.updatedAt}`
      };
    case 'authority-moved':
      return {
        label: `权威已移交 · ${resource}`,
        tone: 'warning',
        detail: `本地副本只读；后续修改需在移交目标进行 · ${view.updatedAt}`
      };
    default:
      return { label: `同步状态未知 · ${resource}`, tone: 'warning', detail: view.updatedAt };
  }
}

export type AuthorityHandoffState = 'in-progress' | 'complete' | 'failed';
export interface AuthorityHandoffView {
  resourceLabel: string;
  from: EntryKind;
  to: EntryKind;
  state: AuthorityHandoffState;
  updatedAt: string;
}

/**
 * Authority moves atomically per resource. A failed handoff keeps the source
 * recoverable and never lets the device clock overwrite the target; the label
 * reflects that instead of optimistically reporting completion.
 */
export function authorityHandoffSummary(view: AuthorityHandoffView): ViewSummary {
  const route = `${peerKindLabel(view.from)} → ${peerKindLabel(view.to)}`;
  switch (view.state) {
    case 'in-progress':
      return {
        label: `移交中：${route}`,
        tone: 'pending',
        detail: `${view.resourceLabel} · 期间本机不覆盖远端 · ${view.updatedAt}`
      };
    case 'complete':
      return {
        label: `已移交：${route}`,
        tone: 'ready',
        detail: `${view.resourceLabel} · 单资源权威已切换 · ${view.updatedAt}`
      };
    case 'failed':
      return {
        label: `移交失败，可恢复：${route}`,
        tone: 'warning',
        detail: `${view.resourceLabel} · 本机权威保持可恢复，未用设备时间覆盖 · ${view.updatedAt}`
      };
    default:
      return { label: `移交状态未知：${route}`, tone: 'warning', detail: view.resourceLabel };
  }
}

export type ResourceAvailability =
  'available' | 'tombstoned' | 'cursor-expired' | 'revoked' | 'restored-backup';

export interface ResourceAvailabilityView {
  resourceLabel: string;
  state: ResourceAvailability;
  updatedAt: string;
}

/**
 * Resource-level availability after deletion, revocation or a stale cursor.
 * A tombstone is a deletion marker, not "gone and free to recreate"; an
 * expired cursor and a restored backup both require an approved full rebuild
 * before any incremental write. Nothing here revives deleted data.
 */
export function resourceAvailabilitySummary(view: ResourceAvailabilityView): ViewSummary {
  const resource = view.resourceLabel;
  switch (view.state) {
    case 'available':
      return { label: `可同步 · ${resource}`, tone: 'ready', detail: `最近更新 ${view.updatedAt}` };
    case 'tombstoned':
      return {
        label: `已删除 · ${resource}`,
        tone: 'offline',
        detail: `墓碑保留为撤回标记；旧设备或恢复的备份不会复活该资源 · ${view.updatedAt}`
      };
    case 'cursor-expired':
      return {
        label: `同步基线过期 · ${resource}`,
        tone: 'warning',
        detail: `需先获准全量重建，不能用过期游标直接增量覆盖 · ${view.updatedAt}`
      };
    case 'revoked':
      return {
        label: `授权已撤销 · ${resource}`,
        tone: 'offline',
        detail: `本机不再同步；已发出的调用按明确窗口处理，不承诺立即收回 · ${view.updatedAt}`
      };
    case 'restored-backup':
      return {
        label: `来自备份恢复 · ${resource}`,
        tone: 'warning',
        detail: `需重新确认并重建同步基线；不把旧快照当作权威 · ${view.updatedAt}`
      };
    default:
      return { label: `资源状态未知 · ${resource}`, tone: 'warning', detail: view.updatedAt };
  }
}
