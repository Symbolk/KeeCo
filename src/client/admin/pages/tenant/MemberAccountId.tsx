import { useEffect, useState } from 'react';
import { Button, CopyableText, Space } from '@keeco/components/basic';
import { apiGet } from '@keeco/shared/api/client';

export function MemberAccountId({ userId }: { userId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ accountId?: string; failed?: boolean }>({});
  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void apiGet<{ accountId: string }>('/api/v1/users/account-id', {
      query: { id: userId },
      signal: controller.signal
    })
      .then(({ accountId }) => {
        if (!controller.signal.aborted) setState(accountId ? { accountId } : { failed: true });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ failed: true });
      });
    return () => controller.abort();
  }, [userId, attempt]);
  if (state.accountId) return <CopyableText value={state.accountId} />;
  if (state.failed)
    return (
      <Space>
        <span>读取失败</span>
        <Button type="link" onClick={() => setAttempt((n) => n + 1)}>
          重试
        </Button>
      </Space>
    );
  return <span role="status">正在读取…</span>;
}
