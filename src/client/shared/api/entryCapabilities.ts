import { apiQuery } from './client';
import { ApiError } from './errors';

export type EntryCapabilityKind = 'agent' | 'plugin' | 'mode';
export interface EntryCapabilityOption {
  id: string;
  kind: EntryCapabilityKind;
  revision: string;
  digest: string;
  name: string;
  summary: string;
  whenToUse: string;
  available: boolean;
  permissionClass: string;
}

export async function getEntryCapabilities(
  kind: EntryCapabilityKind,
  query: string,
  signal?: AbortSignal
): Promise<{ items: EntryCapabilityOption[]; truncated: boolean }> {
  const value = await apiQuery<{ items?: unknown; truncated?: unknown }>(
    '/api/self/v1/entry-capabilities',
    { query: { kind, q: query, limit: 64, includeUnavailable: true }, signal }
  );
  if (!value || !Array.isArray(value.items) || typeof value.truncated !== 'boolean') {
    throw new ApiError(502, '能力目录格式无效');
  }
  const seen = new Set<string>();
  const items: EntryCapabilityOption[] = [];
  for (const raw of value.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(502, '能力目录条目无效');
    }
    const item = raw as Record<string, unknown>;
    if (
      typeof item.id !== 'string' ||
      !item.id ||
      seen.has(item.id) ||
      item.kind !== kind ||
      typeof item.revision !== 'string' ||
      typeof item.digest !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.summary !== 'string' ||
      typeof item.whenToUse !== 'string' ||
      typeof item.available !== 'boolean' ||
      typeof item.permissionClass !== 'string'
    ) {
      throw new ApiError(502, '能力目录条目无效');
    }
    seen.add(item.id);
    items.push(item as unknown as EntryCapabilityOption);
  }
  return { items, truncated: value.truncated };
}
