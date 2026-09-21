import { useCallback, useSyncExternalStore } from 'react';
import type { CollaborationDefaultsView } from '@tlaic/shared/api';

export type CollaborationPermissionMode = 'always_ask' | 'on_demand' | 'full_access';
export type CollaborationThinkingMode = 'low' | 'standard' | 'high';
export type CollaborationSpeedMode = 'fast' | 'balanced' | 'stable';

export interface CollaborationDefaults {
  modelId: string;
  permission: CollaborationPermissionMode;
  thinking: CollaborationThinkingMode;
  speed: CollaborationSpeedMode;
  pluginIds: string[];
}

export const collaborationDefaultsStorageKey = 'tlaic.app.collaboration-defaults';
export const DEFAULT_AGENT_MODEL_ID = 'sophnet/qwen3.7-plus';

export const defaultCollaborationDefaults: CollaborationDefaults = {
  modelId: DEFAULT_AGENT_MODEL_ID,
  permission: 'on_demand',
  thinking: 'standard',
  speed: 'balanced',
  pluginIds: []
};

// Display labels live at the app layer; only this map knows the zh-CN copy.
export const collaborationPermissionLabels: Record<CollaborationPermissionMode, string> = {
  always_ask: '请求批准',
  on_demand: '帮我批准',
  full_access: '完全访问'
};

export const collaborationThinkingLabels: Record<CollaborationThinkingMode, string> = {
  low: '低',
  standard: '标准',
  high: '高'
};

export const collaborationSpeedLabels: Record<CollaborationSpeedMode, string> = {
  fast: '快速',
  balanced: '平衡',
  stable: '稳定'
};

const permissionModes = new Set<CollaborationPermissionMode>([
  'always_ask',
  'on_demand',
  'full_access'
]);
const thinkingModes = new Set<CollaborationThinkingMode>(['low', 'standard', 'high']);
const speedModes = new Set<CollaborationSpeedMode>(['fast', 'balanced', 'stable']);

// Values persisted by older builds used zh-CN labels; migrate them once so
// existing user choices survive the switch to wire-canonical storage.
const legacyPermission: Record<string, CollaborationPermissionMode> = {
  请求批准: 'always_ask',
  帮我批准: 'on_demand',
  完全访问: 'full_access'
};
const legacyThinking: Record<string, CollaborationThinkingMode> = {
  低: 'low',
  标准: 'standard',
  高: 'high'
};
const legacySpeed: Record<string, CollaborationSpeedMode> = {
  快速: 'fast',
  平衡: 'balanced',
  稳定: 'stable'
};

const listeners = new Set<() => void>();
let snapshot: CollaborationDefaults = defaultCollaborationDefaults;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function normalizeCollaborationDefaults(value: unknown): CollaborationDefaults {
  if (!isRecord(value)) return defaultCollaborationDefaults;
  const modelId =
    typeof value.modelId === 'string' && value.modelId.trim()
      ? value.modelId
      : defaultCollaborationDefaults.modelId;
  const rawPermission = String(value.permission ?? '');
  const rawThinking = String(value.thinking ?? '');
  const rawSpeed = String(value.speed ?? '');
  const permission = permissionModes.has(rawPermission as CollaborationPermissionMode)
    ? (rawPermission as CollaborationPermissionMode)
    : (legacyPermission[rawPermission] ?? defaultCollaborationDefaults.permission);
  const thinking = thinkingModes.has(rawThinking as CollaborationThinkingMode)
    ? (rawThinking as CollaborationThinkingMode)
    : (legacyThinking[rawThinking] ?? defaultCollaborationDefaults.thinking);
  const speed = speedModes.has(rawSpeed as CollaborationSpeedMode)
    ? (rawSpeed as CollaborationSpeedMode)
    : (legacySpeed[rawSpeed] ?? defaultCollaborationDefaults.speed);
  const pluginIds = Array.isArray(value.pluginIds)
    ? [
        ...new Set(
          value.pluginIds
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean)
        )
      ].sort()
    : [];
  return { modelId, permission, thinking, speed, pluginIds };
}

function sameDefaults(left: CollaborationDefaults, right: CollaborationDefaults) {
  return (
    left.modelId === right.modelId &&
    left.permission === right.permission &&
    left.thinking === right.thinking &&
    left.speed === right.speed &&
    left.pluginIds.length === right.pluginIds.length &&
    left.pluginIds.every((value, index) => value === right.pluginIds[index])
  );
}

export function sameCollaborationDefaults(
  left: CollaborationDefaults,
  right: CollaborationDefaults
) {
  return sameDefaults(left, right);
}

function readStoredDefaults(): CollaborationDefaults {
  try {
    const raw = window.localStorage.getItem(collaborationDefaultsStorageKey);
    if (!raw) return defaultCollaborationDefaults;
    return normalizeCollaborationDefaults(JSON.parse(raw) as unknown);
  } catch {
    return defaultCollaborationDefaults;
  }
}

export function readCollaborationDefaults() {
  const next = readStoredDefaults();
  if (sameDefaults(snapshot, next)) return snapshot;
  snapshot = next;
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit() {
  listeners.forEach((listener) => listener());
}

export function writeCollaborationDefaults(next: CollaborationDefaults) {
  const normalized = normalizeCollaborationDefaults(next);
  try {
    window.localStorage.setItem(collaborationDefaultsStorageKey, JSON.stringify(normalized));
  } catch {
    // Ignore quota or private-mode failures; the in-memory snapshot still updates.
  }
  snapshot = normalized;
  emit();
}

export function updateCollaborationDefaults(patch: Partial<CollaborationDefaults>) {
  writeCollaborationDefaults({ ...readCollaborationDefaults(), ...patch });
}

export function collaborationDefaultsToWire(
  defaults: CollaborationDefaults
): CollaborationDefaultsView {
  return {
    modelPreference: defaults.modelId,
    permissionMode: defaults.permission,
    thinkingEffort: defaults.thinking,
    speedPreference: defaults.speed,
    pluginIds: defaults.pluginIds
  };
}

export function collaborationDefaultsFromWire(
  value: CollaborationDefaultsView
): CollaborationDefaults {
  return normalizeCollaborationDefaults({
    modelId: value.modelPreference,
    permission: value.permissionMode,
    thinking: value.thinkingEffort,
    speed: value.speedPreference,
    pluginIds: value.pluginIds
  });
}

export function useCollaborationDefaults() {
  const defaults = useSyncExternalStore(
    subscribe,
    readCollaborationDefaults,
    () => defaultCollaborationDefaults
  );
  const update = useCallback((patch: Partial<CollaborationDefaults>) => {
    updateCollaborationDefaults(patch);
  }, []);
  return [defaults, update] as const;
}
