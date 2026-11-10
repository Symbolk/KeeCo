import { apiCommand, apiQuery } from './client';
import { ApiError } from './errors';

export interface EntryContextRef {
  kind: 'matter' | 'collaboration';
  id: string;
}
export interface EntryContextOption extends EntryContextRef {
  title: string;
  summary: string;
  canContinue: boolean;
}
export interface EntryRoutingDecision {
  target?: EntryContextRef;
  targetInfo?: EntryContextOption;
  context: EntryContextRef[];
  scene: 'general' | 'research' | 'office' | 'meeting' | 'analysis' | 'industry' | 'scheduling';
  reason: string;
}
function isRef(value: unknown): value is EntryContextRef {
  if (!value || typeof value !== 'object') return false;
  const ref = value as EntryContextRef;
  return (
    ['matter', 'collaboration'].includes(ref.kind) &&
    typeof ref.id === 'string' &&
    ref.id.length > 0
  );
}
export async function getEntryContextOptions(
  signal?: AbortSignal
): Promise<{ items: EntryContextOption[]; truncated: boolean }> {
  const value = await apiQuery<{ items: EntryContextOption[]; truncated: boolean }>(
    '/api/self/v1/entry-context',
    { signal }
  );
  if (
    !value ||
    !Array.isArray(value.items) ||
    typeof value.truncated !== 'boolean' ||
    value.items.some(
      (item) =>
        !isRef(item) ||
        typeof item.title !== 'string' ||
        typeof item.summary !== 'string' ||
        typeof item.canContinue !== 'boolean'
    )
  )
    throw new ApiError(502, '上下文目录格式无效');
  return value;
}
export async function resolveSuperEntry(
  body: {
    goal: string;
    requestKey: string;
    modelPreference: string;
  },
  signal?: AbortSignal
): Promise<EntryRoutingDecision> {
  const value = await apiCommand<EntryRoutingDecision>('/api/self/v1/entry/resolve', body, {
    signal
  });
  if (
    !value ||
    (value.target && !isRef(value.target)) ||
    (value.targetInfo &&
      (!isRef(value.targetInfo) ||
        !value.target ||
        value.targetInfo.id !== value.target.id ||
        value.targetInfo.kind !== value.target.kind ||
        typeof value.targetInfo.title !== 'string' ||
        typeof value.targetInfo.summary !== 'string' ||
        value.targetInfo.canContinue !== true)) ||
    !Array.isArray(value.context) ||
    value.context.length > 4 ||
    value.context.some((ref) => !isRef(ref)) ||
    typeof value.reason !== 'string' ||
    !['general', 'research', 'office', 'meeting', 'analysis', 'industry', 'scheduling'].includes(
      value.scene
    )
  )
    throw new ApiError(502, '智能入口返回结果无效');
  return value;
}
