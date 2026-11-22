import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { Disclosure, Select } from '@keeco/components/basic';
import { useState } from 'react';
import { useMutation, useQuery, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@keeco/components/basic/Controls';
import { apiCommand, apiGet } from '@keeco/shared/api';
import type { KeeEvent } from '@keeco/contracts';
import { listSessions } from '../session/sessionApi';
import { ReadError } from './KeeSessionFeed';
import { formatTime } from './KeeActivityRecords';
type SyncTarget = import('@keeco/contracts').KeeContribution['target'];
export function SyncSettings({
  scope,
  events,
  target
}: {
  scope: string;
  events: KeeEvent[];
  target: SyncTarget | undefined;
}) {
  const [source, setSource] = useState('');
  const client = useQueryClient();
  const key = ['kee-sync-settings', scope];
  const settings = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      apiGet<{
        subscriptions: {
          id: string;
          sourceSessionId: string;
          target: SyncTarget;
          status: string;
          enabled: boolean;
          lastSent: string | null;
        }[];
        history: {
          subscription: string;
          revision: number;
          subject: string;
          withdrawal: number;
          requested: string;
          confirmed: string | null;
        }[];
      }>('/api/v1/kee/sync', { signal }),
    gcTime: 0,
    refetchInterval: 6000
  });
  const change = useMutation({
    mutationFn: (body: unknown) => apiCommand('/api/v1/kee/sync', body),
    onSettled: () => client.invalidateQueries({ queryKey: key })
  });
  const sessions = useInfiniteQuery({
    queryKey: ['kee-sync-sources', scope],
    enabled: !!target,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      listSessions({ limit: 50, ...(pageParam ? { cursor: pageParam } : {}) }),
    getNextPageParam: (p) => p.nextCursor,
    gcTime: 0
  });
  const sources = new Map(events.map((e) => [e.sessionId, e.sessionTitle]));
  for (const page of sessions.data?.pages ?? [])
    for (const session of page.sessions) sources.set(session.id, session.title || '未命名会话');
  const labels: Record<string, string> = {
    queued: '等待首次同步',
    sending: '正在同步',
    synced: '已同步',
    unavailable: '尚未取得同步回执',
    stopping: '正在撤回共享副本',
    stopped: '已停止共享',
    too_large: '这份记录超过同步大小限制'
  };
  if (!target && settings.isSuccess && !settings.data.subscriptions.length) return null;
  return (
    <section>
      <h2>持续同步到我的企业账号</h2>
      {target && (
        <>
          <label>
            来源会话{' '}
            <Select
              value={source}
              onChange={(value) => setSource(value)}
              aria-label="来源会话"
              options={[
                { value: '', label: '选择会话' },
                ...Array.from(sources, ([id, title]) => ({ value: id, label: title }))
              ]}
            />
          </label>
          {sessions.isError && <ReadError retry={() => void sessions.refetch()} />}
          {sessions.hasNextPage && (
            <Button
              disabled={sessions.isFetchingNextPage}
              onClick={() => void sessions.fetchNextPage()}
            >
              更多会话
            </Button>
          )}
          <p>
            同步所选会话的观察、判断、授权记录、记忆和做法。副本保存在你连接的企业服务中，限你的账号和另获授权的设备读取。
          </p>
          <Button
            disabled={!source || change.isPending}
            onClick={() => change.mutate({ action: 'start', sourceSessionId: source, target })}
          >
            开始持续同步
          </Button>
        </>
      )}
      {settings.isError ? (
        <ReadError retry={() => void settings.refetch()} />
      ) : (
        settings.data?.subscriptions.map((s) => (
          <div key={s.id}>
            <p>
              {sources.get(s.sourceSessionId) ?? s.sourceSessionId} · {labels[s.status] ?? s.status}
            </p>
            <Disclosure>
              <Disclosure.Summary>同步授权与记录</Disclosure.Summary>
              <p>
                目标会话 {s.target.sessionId} · 授权 {s.target.grantId}
              </p>
              {s.lastSent && <p>最近回执 {formatTime(s.lastSent)}</p>}
              {settings.data.history
                .filter((h) => h.subscription === s.id)
                .map((h) => (
                  <p key={h.revision}>
                    {formatTime(h.requested)} · Kee 代表你{h.withdrawal ? '撤回共享' : '同步记录'} ·
                    版本 {h.revision} · {h.confirmed ? '已确认' : '尚无回执'} · Kee {h.subject}
                  </p>
                ))}
            </Disclosure>
            {s.enabled && (
              <Button
                disabled={change.isPending}
                onClick={() => change.mutate({ action: 'stop', id: s.id })}
              >
                停止同步
              </Button>
            )}
          </div>
        ))
      )}
      {change.isError && (
        <StatusNotice as="p" tone="error" role="alert">
          {change.error.message}
        </StatusNotice>
      )}
    </section>
  );
}
