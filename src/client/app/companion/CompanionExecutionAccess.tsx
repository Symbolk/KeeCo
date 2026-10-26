import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@keeco/shared/auth';
import { apiRequest } from '@keeco/shared/api/client';
import { Button } from '@keeco/components/basic';
import type { CompanionSettingsView } from '@keeco/contracts';

const basicTools = [
  'agent.capabilities',
  'agent.plan',
  'agent.finish',
  'agent.result',
  'session.question'
];
const calendarTools = ['agenda.events.read', 'agenda.events.create'];
interface Capability {
  id: string;
  enabled: boolean;
  registered?: boolean;
  unavailableReason?: string;
  settingsRevision: number;
  definitionDigest: string;
}
/** Explicit consent edits the existing account policies; each effect still uses ordinary approval. */
export function CompanionExecutionAccess() {
  const { user } = useAuth();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const key = ['companion-execution-access', user?.accountId];
  const capabilitiesKey = ['companion-execution-capabilities', user?.accountId];
  const query = useQuery({
    queryKey: key,
    queryFn: () => apiRequest<CompanionSettingsView>('/api/v1/personal-companion/settings'),
    enabled: !!user?.accountId,
    refetchInterval: 15000,
    retry: false
  });
  const capabilities = useQuery({
    queryKey: capabilitiesKey,
    queryFn: () =>
      apiRequest<{ capabilities: Capability[] }>('/api/v1/account/capability-authorizations'),
    enabled: !!user?.accountId,
    refetchInterval: 15000,
    retry: false
  });
  const record = query.data?.record;
  const permitted = (ids: string[]) =>
    ids.every((id) =>
      capabilities.data?.capabilities.some(
        (item) =>
          item.id === id && item.enabled && item.registered !== false && !item.unavailableReason
      )
    );
  const basicReady = !!record?.settings.enabled && permitted(basicTools);
  const calendarReady =
    basicReady &&
    calendarTools.every((id) =>
      record?.settings.delegatedTools.includes(id as 'agenda.events.read')
    ) &&
    permitted(calendarTools);
  async function allow(calendar: boolean) {
    if (!record || busy || !capabilities.data) return;
    const operation = new AbortController();
    controller.current = operation;
    setBusy(true);
    setError('');
    try {
      const requested = [...basicTools, ...(calendar ? calendarTools : [])];
      const entries = requested.map((id) =>
        capabilities.data!.capabilities.find((item) => item.id === id)
      );
      if (entries.some((item) => !item || item.registered === false || item.unavailableReason))
        throw new Error('当前宿主未接通所需工具');
      const missing = entries.filter((item): item is Capability => !!item && !item.enabled);
      if (missing.length)
        await apiRequest('/api/v1/account/capability-settings/batch', {
          method: 'POST',
          signal: operation.signal,
          body: {
            enabled: true,
            items: missing.map((item) => ({
              capability: item.id,
              revision: item.settingsRevision,
              definitionDigest: item.definitionDigest
            }))
          }
        });
      operation.signal.throwIfAborted();
      const settings = {
        ...record.settings,
        enabled: true,
        delegatedTools: calendar
          ? [
              ...new Set([
                ...record.settings.delegatedTools,
                'agenda.events.read' as const,
                'agenda.events.create' as const
              ])
            ]
          : record.settings.delegatedTools
      };
      const saved = await apiRequest<CompanionSettingsView>('/api/v1/personal-companion/settings', {
        method: 'POST',
        signal: operation.signal,
        body: { expectedRevision: record.revision, settings }
      });
      client.setQueryData(key, saved);
      await client.invalidateQueries({ queryKey: capabilitiesKey });
    } catch (cause) {
      if (!operation.signal.aborted) {
        setError(
          cause instanceof Error && cause.message === '当前宿主未接通所需工具'
            ? cause.message
            : '授权未全部完成，请重新读取后重试'
        );
        void query.refetch();
        void capabilities.refetch();
      }
    } finally {
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  return (
    <details className="companion-execution-access">
      <summary>
        {query.isError || capabilities.isError
          ? '执行权限读取失败'
          : !record
            ? '正在读取权限…'
            : basicReady
              ? '执行权限'
              : record.settings.enabled
                ? '执行工具尚未获准'
                : '任务执行已暂停'}
      </summary>
      {record && (
        <>
          {!basicReady && (
            <>
              <p>允许发现工具、规划任务、向你提问和返回结果。资源读写仍按各自授权执行。</p>
              <Button
                type="text"
                disabled={busy || !capabilities.data || query.data?.runtime.state === 'unavailable'}
                onClick={() => void allow(false)}
              >
                开启任务执行
              </Button>
            </>
          )}
          {!calendarReady && (
            <>
              <p>
                允许基础任务工具及日程读取，在 KeeCo
                中创建日程，不发送邀请。实际操作仍遵循工具审批。
              </p>
              <Button
                type="text"
                disabled={busy || !capabilities.data || query.data?.runtime.state === 'unavailable'}
                onClick={() => void allow(true)}
              >
                允许处理 KeeCo 日程
              </Button>
            </>
          )}
          {calendarReady && <p>已允许处理 KeeCo 日程</p>}
        </>
      )}
      {(error || query.isError || capabilities.isError) && (
        <p role="alert">
          {error || '权限读取失败'}
          <Button
            type="text"
            onClick={() => {
              void query.refetch();
              void capabilities.refetch();
            }}
          >
            重新读取
          </Button>
        </p>
      )}
    </details>
  );
}
