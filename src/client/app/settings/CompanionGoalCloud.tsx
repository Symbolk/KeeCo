import { StatusNotice } from '@keeco/components/basic/StatusNotice';
import { authSubjectId } from '@keeco/shared/auth/subject';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Select } from '@keeco/components/basic';
import { apiRequest } from '@keeco/shared/api/client';
import { useAuth } from '@keeco/shared/auth';
import { useAccountConnection } from '../../shared/hooks/useAccountConnection';
import type { SessionGoalView } from '../session/types';

const endpoint = '/api/v1/personal-companion/cloud-goals';
type Receipt = {
  goalId: string;
  connectionId: string;
  sessionId: string;
  state: 'sealed' | 'active';
  lastError: string | null;
};
export function CompanionGoalCloud({
  goal,
  sessionId,
  onMoved
}: {
  goal: SessionGoalView;
  sessionId: string;
  onMoved(): Promise<void>;
}) {
  const { user } = useAuth();
  const connection = useAccountConnection();
  const local = connection.data?.mode === 'local';
  const receipts = useQuery({
    queryKey: ['companion-cloud-goals', authSubjectId(user)],
    queryFn: () => apiRequest<{ data: Receipt[] }>(endpoint),
    enabled: local,
    retry: false,
    refetchInterval: 5000
  });
  const [selection, setSelection] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receipt = receipts.data?.data.find((item) => item.goalId === goal.id);
  const choices = connection.data?.connections.filter((item) => item.state === 'connected') ?? [];
  const selected = selection ?? (choices.length === 1 ? choices[0]?.id : undefined);
  const target = connection.data?.connections.find(
    (item) => item.id === (receipt?.connectionId ?? selected)
  );
  if (!local || (!receipt && !['active', 'paused'].includes(goal.status))) return null;
  async function move() {
    if (busy || !target) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest(endpoint, {
        method: 'POST',
        body: {
          goalId: goal.id,
          sessionId,
          connectionId: target.id,
          expectedRevision: goal.revision
        }
      });
      await onMoved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '迁移结果待确认，请刷新后重试。');
    } finally {
      await receipts.refetch();
      setBusy(false);
    }
  }
  return (
    <div className="companion-goal-cloud">
      {receipt?.state === 'active' ? (
        <StatusNotice as="p" tone="info" role="status">
          已迁至云端。
          {target && (
            <a
              href={`${target.baseUrl.replace(/\/$/, '')}/session/${encodeURIComponent(receipt.sessionId)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              打开云端目标
            </a>
          )}
        </StatusNotice>
      ) : (
        <>
          {receipt ? (
            <StatusNotice as="p" tone="info" role="status">
              本地已停止，等待云端确认。确认前请保持本机在线。
            </StatusNotice>
          ) : (
            <>
              {!choices.length ? (
                <p>请先连接云端并认领为同一账号。</p>
              ) : (
                <>
                  <Select
                    aria-label="目标运行的云端"
                    value={selected}
                    onChange={setSelection}
                    disabled={busy}
                    placeholder="选择云端"
                    options={choices.map((item) => ({
                      value: item.id,
                      label: item.name || new URL(item.baseUrl).hostname
                    }))}
                  />
                  <p>
                    将目标和相关聊天迁至所选云端；确认后本地停止此目标，云端沿用剩余预算。需先在云端设置中允许接收。
                  </p>
                </>
              )}
            </>
          )}
          <Button
            type="primary"
            disabled={busy || !target || receipts.isLoading || receipts.isError}
            onClick={() => void move()}
          >
            {busy ? '正在迁移…' : receipt ? '重试云端确认' : '迁至云端'}
          </Button>
        </>
      )}
      {receipts.isError && (
        <StatusNotice as="p" tone="error" role="alert">
          迁移状态读取失败。
          <Button type="text" onClick={() => void receipts.refetch()}>
            重试
          </Button>
        </StatusNotice>
      )}
      {error && (
        <StatusNotice as="p" tone="error" role="alert">
          {error}
        </StatusNotice>
      )}
    </div>
  );
}
