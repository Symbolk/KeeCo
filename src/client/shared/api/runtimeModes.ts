import { apiQuery } from './client';
import { ApiError } from './errors';

export interface RuntimeModeSelection {
  id: string;
  revision?: string;
}

export interface RuntimeModeView extends RuntimeModeSelection {
  revision: string;
  name: string;
  summary: string;
  mechanism: { name: string; idea: string };
  packageKey: string;
  providerVersion: string;
}

export interface RuntimeModeItem extends RuntimeModeView {
  packageName: string;
  group: string;
  available: boolean;
  reasonCode: string;
  reason: string;
  legacyKey?: string;
}

export interface RuntimeModeCatalog {
  revision: string;
  defaultId: string;
  items: RuntimeModeItem[];
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isRuntimeModeView(value: unknown): value is RuntimeModeView {
  if (!record(value) || !record(value.mechanism)) return false;
  return (
    ['id', 'revision', 'name', 'summary', 'packageKey', 'providerVersion'].every(
      (key) => typeof value[key] === 'string' && value[key].length > 0
    ) &&
    typeof value.mechanism.name === 'string' &&
    typeof value.mechanism.idea === 'string'
  );
}

export function parseRuntimeModeCatalog(value: unknown): RuntimeModeCatalog {
  if (
    !record(value) ||
    typeof value.revision !== 'string' ||
    typeof value.defaultId !== 'string' ||
    !Array.isArray(value.items)
  ) {
    throw new ApiError(502, '执行机制目录格式无效');
  }
  const ids = new Set<string>();
  for (const item of value.items) {
    if (
      !isRuntimeModeView(item) ||
      !record(item) ||
      ids.has(item.id) ||
      typeof item.available !== 'boolean' ||
      typeof item.group !== 'string' ||
      typeof item.packageName !== 'string' ||
      typeof item.reason !== 'string' ||
      typeof item.reasonCode !== 'string' ||
      (item.legacyKey !== undefined && typeof item.legacyKey !== 'string') ||
      (!item.available && !item.reason)
    ) {
      throw new ApiError(502, '执行机制目录包含无效条目');
    }
    ids.add(item.id);
  }
  if (
    value.defaultId &&
    !value.items.some((item: RuntimeModeItem) => item.id === value.defaultId && item.available)
  ) {
    throw new ApiError(502, '默认执行机制不可用');
  }
  return value as unknown as RuntimeModeCatalog;
}

export async function getRuntimeModes(signal?: AbortSignal): Promise<RuntimeModeCatalog> {
  return parseRuntimeModeCatalog(
    await apiQuery<unknown>('/api/runtime/v1/runtime-modes', { signal })
  );
}

/** A saved revision remains exact; legacy identity-only drafts resolve to the current catalog item. */
export function selectedRuntimeMode(
  catalog: RuntimeModeCatalog | undefined,
  selection: RuntimeModeSelection | undefined,
  legacyKey?: string
): RuntimeModeItem | undefined {
  return catalog?.items.find(
    (item) =>
      item.available &&
      (selection
        ? item.id === selection.id &&
          (selection.revision === undefined || selection.revision === item.revision)
        : legacyKey
          ? item.legacyKey === legacyKey
          : item.id === catalog.defaultId)
  );
}
